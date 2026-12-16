import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type {
  McpConnectionConfig,
  McpStatusResponse,
  McpToolInfo,
} from '@jssp/shared';
import { jsonSchema, tool, type ToolSet } from 'ai';
import { LAB_TOOLS, MUTATING_TOOLS, type LabContext } from './labContext.js';

// Local filesystem paths and credentials are not evidence for the browser or model.
function publicToolField(key: string, value: unknown): unknown {
  if (/^(directory|path|output_dir|runs_dir|api_key|authorization|token|password)$/i.test(key)) return undefined;
  return value;
}

function cleanError(message: string): string {
  return message.replace(/(?:https?|file):\/\/\S+/gi, '[destino]')
    .replace(/(?:[A-Za-z]:[\\/]|\/(?:Users|home|tmp)\/)[^\r\n'"<>]+/g, '[ruta local]')
    .replace(/(?:api[_-]?key|authorization|token|password)\s*[:=]\s*\S+/gi, '[dato privado]')
    .slice(0, 500);
}

/**
 * Administra la conexión del Gateway con el servidor MCP de KM-GA.
 * Soporta los 3 transportes estándar de MCP:
 * - Streamable HTTP (`http`)
 * - Server-Sent Events (`sse`)
 * - Proceso local (`stdio`)
 *
 * Al conectarse, descubre automáticamente las herramientas expuestas por el MCP
 * y las traduce a herramientas compatibles con Vercel AI SDK.
 */
export class McpClientManager {
  private client: Client | null = null;
  private config: McpConnectionConfig = { transport: 'none' };
  private tools: McpToolInfo[] = [];
  private localConnection?: Promise<McpStatusResponse>;
  private lastError: string | null = null;

  constructor(initialConfig?: McpConnectionConfig) {
    if (initialConfig) {
      this.config = initialConfig;
    }
  }

  async initIfConfigured(): Promise<void> {
    if (this.config.transport !== 'none') {
      try {
        await this.connect(this.config);
      } catch (err) {
        this.lastError =
          err instanceof Error ? err.message : 'Error al conectar MCP inicial';
      }
    }
  }

  async connectLocal(config: McpConnectionConfig): Promise<McpStatusResponse> {
    if (this.client && this.config.command === config.command && this.config.transport === 'stdio'
      && JSON.stringify(this.config.args) === JSON.stringify(config.args)) return this.getStatus();
    const env: Record<string, string> = {};
    for (const key of ['KMGA_LAB_ROOT', 'KMGA_RUNS_DIR', 'KMGA_CATALOG_DIR', 'KMGA_KNOWLEDGE_DIR', 'KMGA_EXECUTABLE']) {
      if (process.env[key]) env[key] = process.env[key]!;
    }
    this.localConnection ??= this.connect(config, env).finally(() => { this.localConnection = undefined; });
    return this.localConnection;
  }

  async connect(config: McpConnectionConfig, localEnv?: Record<string, string>): Promise<McpStatusResponse> {
    await this.disconnect();
    this.config = config;
    this.lastError = null;

    if (config.transport === 'none') {
      return this.getStatus();
    }

    const client = new Client({
      name: 'jssp-kmga-gateway',
      version: '0.1.0',
    });

    try {
      if (config.transport === 'http') {
        if (!config.serverUrl) {
          throw new Error('Se requiere serverUrl para el transporte MCP HTTP.');
        }
        const transport = new StreamableHTTPClientTransport(new URL(config.serverUrl));
        await client.connect(transport);
      } else if (config.transport === 'sse') {
        if (!config.serverUrl) {
          throw new Error('Se requiere serverUrl para el transporte MCP SSE.');
        }
        const transport = new SSEClientTransport(new URL(config.serverUrl));
        await client.connect(transport);
      } else if (config.transport === 'stdio') {
        if (!config.command) {
          throw new Error('Se requiere command para el transporte MCP stdio.');
        }
        const transport = new StdioClientTransport({
          command: config.command,
          args: config.args ?? [],
          env: localEnv,
        });
        await client.connect(transport);
      }

      const listed = await client.listTools();
      this.client = client;
      this.tools = (listed.tools ?? []).map((t) => ({
        name: t.name,
        description: t.description,
        inputSchema: (t.inputSchema as Record<string, unknown>) ?? {
          type: 'object',
          properties: {},
        },
      }));
    } catch (err) {
      this.client = null;
      this.tools = [];
      this.lastError = err instanceof Error ? err.message : String(err);
      try {
        await client.close();
      } catch {
        // Ignorar error de cierre tras fallo de conexión
      }
      throw err;
    }

    return this.getStatus();
  }

  async disconnect(): Promise<void> {
    if (this.client) {
      try {
        await this.client.close();
      } catch {
        // Ignorar errores de cierre
      }
    }
    this.client = null;
    this.tools = [];
    this.config = { transport: 'none' };
    this.lastError = null;
  }

  getStatus(): McpStatusResponse {
    let target: string | null = null;
    if (this.config.transport === 'stdio') target = 'Proceso local';
    else if (this.config.serverUrl) {
      try { target = new URL(this.config.serverUrl).origin; } catch { /* Invalid or incomplete config */ }
    }

    return {
      connected: this.client !== null,
      transport: this.config.transport,
      target: target || null,
      tools: this.tools,
      lastError: this.lastError ? cleanError(this.lastError) : null,
    };
  }

  hasTool(name: string): boolean {
    return this.client !== null && this.tools.some((t) => t.name === name);
  }

  /**
   * Invoca una herramienta del servidor y devuelve su respuesta JSON ya interpretada.
   * Lanza un error si no hay conexión o si la herramienta responde con error.
   */
  async callToolJson<T>(name: string, args: Record<string, unknown>): Promise<T> {
    if (!this.client) {
      throw new Error('No hay conexión con el servidor MCP.');
    }
    let result;
    try {
      result = await this.client.callTool({ name, arguments: args });
    } catch {
      throw new Error('Falló la comunicación con el servidor MCP.');
    }
    const content = Array.isArray(result.content) ? result.content : [];
    const text = content
      .filter((part): part is { type: 'text'; text: string } => part?.type === 'text')
      .map((part) => part.text)
      .join('');
    if (result.isError) {
      throw new Error(cleanError(text) || `La herramienta ${name} respondió con error.`);
    }
    try {
      const data = text ? JSON.parse(text) : result.structuredContent;
      return JSON.parse(JSON.stringify(data, publicToolField)) as T;
    } catch {
      throw new Error('El servidor MCP devolvió una respuesta que no es JSON válido.');
    }
  }

  /**
   * Expone todas las tools descubiertas del servidor MCP en formato Vercel AI SDK ToolSet.
   */
  getAiSdkTools(lab: LabContext, reviewActions = false): ToolSet {
    if (!this.client || this.tools.length === 0) {
      return {};
    }

    const toolSet: ToolSet = {};

    for (const mcpTool of this.tools) {
      if (!LAB_TOOLS.has(mcpTool.name) || (reviewActions && MUTATING_TOOLS.has(mcpTool.name))) continue;
      const schema =
        mcpTool.inputSchema && typeof mcpTool.inputSchema === 'object'
          ? mcpTool.inputSchema
          : { type: 'object', properties: {} };

      toolSet[mcpTool.name] = tool({
        description:
          mcpTool.description || `Herramienta MCP remota: ${mcpTool.name}`,
        inputSchema: jsonSchema(schema),
        execute: async (args) => {
          return lab.call(mcpTool.name, (args as Record<string, unknown>) ?? {});
        },
      });
    }

    return toolSet;
  }
}
