import { Router } from 'express';
import {
  convertToModelMessages,
  stepCountIs,
  streamText,
  tool,
  type LanguageModel,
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
import { KmGaParamsSchema, validateKmGaParams } from '../mcp/mcpContract.js';
import type { McpClientManager } from '../mcp/mcpManager.js';
import type { RagService } from '../rag/ragService.js';
import { bindInstance, LabContext, LabError } from '../mcp/labContext.js';

interface ChatRequestBody {
  messages: UIMessage[];
  instance?: JsspInstance | null;
  preferences?: OperatorPreference[];
  kmGaParams?: KmGaParams | null;
  model?: string;
  activeRunHandle?: string;
  reviewActions?: boolean;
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

/**
 * Pasos por mensaje: iniciar la corrida, esperar (hasta dos veces), obtener el
 * resultado y responder, con margen para preparar parámetros o consultar el historial.
 */
const MAX_STEPS = 8;

export function createChatRouter(deps: {
  getConfig: () => GatewayConfig;
  mcpManager: McpClientManager;
  ragService: RagService;
  /** Sustituye al proveedor real; se usa en pruebas con un modelo simulado. */
  createModel?: (apiKey: string, modelId: string) => LanguageModel;
}) {
  const router = Router();
  const createModel = deps.createModel ?? createGeminiModel;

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
      if ((body.reviewActions !== undefined && typeof body.reviewActions !== 'boolean') ||
          (body.activeRunHandle != null && (typeof body.activeRunHandle !== 'string' || !/^[a-f0-9]{32}$/i.test(body.activeRunHandle)))) {
        throw new LabError(400, 'El modo de revisión o el identificador de corrida no es válido.');
      }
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

      // Recuperación previa a la generación: conocimiento e historial de la instancia activa
      const instance = bindInstance(body.instance, config.samplesDir);
      const lab = new LabContext(deps.mcpManager, instance);
      const ragContext = await deps.ragService.retrieveContext({
        query: extractTextFromUIMessage(lastUserMsg),
        instance, lab, activeRunHandle: body.activeRunHandle,
        preferences: body.preferences ?? [],
      });

      const mcpStatus = deps.mcpManager.getStatus();
      const systemPrompt = buildCacheFriendlySystemPrompt({
        instance, reviewActions: body.reviewActions,
        preferences: body.preferences ?? [],
        kmGaParams: body.kmGaParams ?? null,
        mcpStatus,
        ragContext,
      });

      // Herramienta auxiliar local + herramientas descubiertas del servidor MCP de KM-GA
      const localTools: ToolSet = {
        prepare_kmga_config: tool({
          description:
            'Valida una propuesta de parámetros de KM-GA sin ejecutar nada. Usa los mismos nombres que kmga_start_run; sirve para proponer una configuración al operador antes de lanzarla o cuando el servidor MCP no está conectado.',
          inputSchema: z.object({
            params: KmGaParamsSchema,
            rationale: z
              .string()
              .describe(
                'Justificación breve de los parámetros sugeridos según instancia y preferencias',
              ),
          }),
          execute: async ({ params, rationale }) => {
            const errors = validateKmGaParams(params);
            const valid = errors.length === 0;
            return {
              valid,
              errors,
              readyForMcp: valid,
              mcpConnected: mcpStatus.connected,
              instanceName: instance?.name ?? null,
              params,
              rationale,
              note: !valid
                ? 'La configuración no es admisible. Corrige los errores antes de proponerla.'
                : body.reviewActions
                  ? 'Propuesta lista para revisar en el formulario. El botón Ejecutar inicia la corrida.'
                  : mcpStatus.connected
                  ? 'Parámetros válidos. Para ejecutar, pásalos tal cual a kmga_start_run junto con instance.'
                  : 'Parámetros válidos. Se podrán ejecutar cuando el servidor MCP de KM-GA esté conectado.',
            };
          },
        }),
      };

      const mcpTools = deps.mcpManager.getAiSdkTools(lab, body.reviewActions);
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
        model: createModel(apiKey, modelId),
        system: systemPrompt,
        messages: modelMessages,
        tools,
        stopWhen: stepCountIs(MAX_STEPS),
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
              ragContext,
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
        res.status(err instanceof LabError ? err.status : 500).json({ error: message });
      } else {
        res.end();
      }
    }
  });

  return router;
}
