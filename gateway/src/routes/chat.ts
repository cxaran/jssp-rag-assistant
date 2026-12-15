import { Router } from 'express';
import {
  convertToModelMessages,
  stepCountIs,
  streamText,
  tool,
  type ToolSet,
  type UIMessage,
} from 'ai';
import { z } from 'zod';
import type {
  JsspInstance,
  KmGaParams,
  OperatorPreference,
} from '@jssp/shared';
import type { GatewayConfig } from '../config.js';
import { createGeminiModel } from '../llm/geminiProvider.js';
import { buildCacheFriendlySystemPrompt } from '../llm/promptBuilder.js';
import { KmGaParamsSchema } from '../mcp/mcpContract.js';
import type { McpClientManager } from '../mcp/mcpManager.js';
import type { RagService } from '../rag/ragService.js';

interface ChatRequestBody {
  messages: UIMessage[];
  instance?: JsspInstance | null;
  preferences?: OperatorPreference[];
  kmGaParams?: KmGaParams | null;
  model?: string;
}

function extractTextFromUIMessage(msg?: UIMessage): string {
  if (!msg) return '';
  if (Array.isArray(msg.parts)) {
    return msg.parts
      .filter((p): p is { type: 'text'; text: string } => p.type === 'text')
      .map((p) => p.text)
      .join('\n');
  }
  const legacyContent = (msg as unknown as { content?: unknown }).content;
  return typeof legacyContent === 'string' ? legacyContent : '';
}

export function createChatRouter(deps: {
  getConfig: () => GatewayConfig;
  mcpManager: McpClientManager;
  ragService: RagService;
}) {
  const router = Router();

  router.post('/', async (req, res) => {
    try {
      const body = req.body as ChatRequestBody;
      if (!Array.isArray(body?.messages) || body.messages.length === 0) {
        res.status(400).json({
          error:
            'Se requiere un arreglo no vacío en `messages` (arquitectura sin estado).',
        });
        return;
      }

      const config = deps.getConfig();
      const headerApiKey = req.header('x-gemini-api-key')?.trim();
      const apiKey = headerApiKey || config.defaultApiKey;

      if (!apiKey) {
        res.status(401).json({
          error:
            'No hay GEMINI_API_KEY configurada. Ingresa tu API key en Configuración o en el archivo .env.',
        });
        return;
      }

      const modelId = body.model?.trim() || config.defaultModel;
      const lastUserMsg = [...body.messages]
        .reverse()
        .find((m) => m.role === 'user');

      // Hook RAG (stub en Ronda 1, transparente para Ronda 2)
      const ragContext = await deps.ragService.retrieveContext({
        query: extractTextFromUIMessage(lastUserMsg),
        instance: body.instance ?? null,
        preferences: body.preferences ?? [],
      });

      const mcpStatus = deps.mcpManager.getStatus();
      const systemPrompt = buildCacheFriendlySystemPrompt({
        instance: body.instance ?? null,
        preferences: body.preferences ?? [],
        kmGaParams: body.kmGaParams ?? null,
        mcpStatus,
        ragContext,
      });

      // Herramienta auxiliar local + herramientas descubiertas del servidor MCP de Jordan
      const localTools: ToolSet = {
        prepare_kmga_config: tool({
          description:
            'Valida y estructura una propuesta de parámetros del algoritmo KM-GA lista para enviarse al servidor MCP cuando esté conectado.',
          inputSchema: z.object({
            params: KmGaParamsSchema,
            rationale: z
              .string()
              .describe(
                'Justificación breve de los parámetros sugeridos según instancia y preferencias',
              ),
          }),
          execute: async ({ params, rationale }) => ({
            readyForMcp: true,
            mcpConnected: mcpStatus.connected,
            instanceName: body.instance?.name ?? null,
            params,
            rationale,
            note: mcpStatus.connected
              ? 'Parámetros validados. Puedes invocar la herramienta MCP de ejecución.'
              : 'Parámetros validados y listos para el servidor MCP de Jordan (actualmente desconectado).',
          }),
        }),
      };

      const mcpTools = deps.mcpManager.getAiSdkTools();
      const tools: ToolSet = {
        ...localTools,
        ...mcpTools,
      };

      // Normaliza mensajes por si algún cliente externo envía formato simple { role, content }
      const normalizedUiMessages: UIMessage[] = body.messages.map((m, idx) => {
        if (Array.isArray(m.parts)) {
          return m;
        }
        const text = extractTextFromUIMessage(m);
        return {
          id: m.id || `msg-${idx}`,
          role: m.role,
          parts: [{ type: 'text', text }],
        };
      });

      const modelMessages = await convertToModelMessages(normalizedUiMessages, {
        tools,
      });

      const result = streamText({
        model: createGeminiModel(apiKey, modelId),
        system: systemPrompt,
        messages: modelMessages,
        tools,
        stopWhen: stepCountIs(5),
      });

      result.pipeUIMessageStreamToResponse(res, {
        messageMetadata: ({ part }) => {
          if (part.type === 'finish') {
            const usage = part.totalUsage;
            return {
              model: modelId,
              inputTokens: usage.inputTokens ?? 0,
              outputTokens: usage.outputTokens ?? 0,
              cachedTokens: usage.inputTokenDetails?.cacheReadTokens ?? 0,
              mcpConnected: mcpStatus.connected,
              ragStatus: ragContext.status,
            };
          }
          return undefined;
        },
        onError: (err) => {
          const message = err instanceof Error ? err.message : String(err);
          return `Error del proveedor Gemini: ${message}`;
        },
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (!res.headersSent) {
        res.status(500).json({ error: message });
      } else {
        res.end();
      }
    }
  });

  return router;
}
