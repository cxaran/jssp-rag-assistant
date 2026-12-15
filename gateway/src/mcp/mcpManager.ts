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

  async connect(config: McpConnectionConfig): Promise<McpStatusResponse> {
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
    const target =
      this.config.transport === 'stdio'
        ? [this.config.command, ...(this.config.args ?? [])].filter(Boolean).join(' ')
        : this.config.serverUrl ?? null;

    return {
      connected: this.client !== null,
      transport: this.config.transport,
      target: target || null,
      tools: this.tools,
      lastError: this.lastError,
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
    const result = await this.client.callTool({ name, arguments: args });
    const content = Array.isArray(result.content) ? result.content : [];
    const text = content
      .filter((part): part is { type: 'text'; text: string } => part?.type === 'text')
      .map((part) => part.text)
      .join('');
    if (result.isError) {
      throw new Error(text || `La herramienta ${name} respondió con error.`);
    }
    return JSON.parse(text) as T;
  }

  /**
   * Expone todas las tools descubiertas del servidor MCP en formato Vercel AI SDK ToolSet.
   */
  getAiSdkTools(): ToolSet {
    if (!this.client || this.tools.length === 0) {
      return {};
    }

    const activeClient = this.client;
    const toolSet: ToolSet = {};

    for (const mcpTool of this.tools) {
      const schema =
        mcpTool.inputSchema && typeof mcpTool.inputSchema === 'object'
          ? mcpTool.inputSchema
          : { type: 'object', properties: {} };

      toolSet[mcpTool.name] = tool({
        description:
          mcpTool.description || `Herramienta MCP remota: ${mcpTool.name}`,
        inputSchema: jsonSchema(schema),
        execute: async (args) => {
          const result = await activeClient.callTool({
            name: mcpTool.name,
            arguments: (args as Record<string, unknown>) ?? {},
          });
          return result;
        },
      });
    }

    return toolSet;
  }
}
