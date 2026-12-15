import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import cors from 'cors';
import express from 'express';
import { loadGatewayConfig, type GatewayConfig } from './config.js';
import { AVAILABLE_GEMINI_MODELS } from './llm/geminiProvider.js';
import { McpClientManager } from './mcp/mcpManager.js';
import { McpRagService, type RagService } from './rag/ragService.js';
import { createChatRouter } from './routes/chat.js';
import { createInstancesRouter } from './routes/instances.js';
import { createMcpRouter } from './routes/mcp.js';

export interface GatewayRuntime {
  app: express.Express;
  config: GatewayConfig;
  mcpManager: McpClientManager;
  ragService: RagService;
  updateRuntimeConfig: (patch: { apiKey?: string; model?: string }) => void;
}

/** Dependencias sustituibles en pruebas. */
export interface GatewayDependencies {
  createModel?: Parameters<typeof createChatRouter>[0]['createModel'];
}

export function createGatewayApp(
  overrides: Partial<GatewayConfig> = {},
  dependencies: GatewayDependencies = {},
): GatewayRuntime {
  let config = loadGatewayConfig(overrides);
  const mcpManager = new McpClientManager(config.initialMcpConfig);
  // La base de conocimiento y la de soluciones viven en el servidor MCP de KM-GA.
  const ragService = new McpRagService(mcpManager);

  const app = express();

  app.use(
    cors({
      origin: true,
      credentials: false,
      allowedHeaders: ['Content-Type', 'Authorization', 'x-gemini-api-key'],
    }),
  );
  app.use(express.json({ limit: '5mb' }));

  const getConfig = () => config;
  const updateRuntimeConfig = (patch: { apiKey?: string; model?: string }) => {
    config = {
      ...config,
      defaultApiKey:
        patch.apiKey !== undefined ? patch.apiKey : config.defaultApiKey,
      defaultModel:
        patch.model !== undefined ? patch.model : config.defaultModel,
    };
  };

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'jssp-kmga-gateway',
      stateless: true,
      hasDefaultApiKey: Boolean(config.defaultApiKey),
      defaultModel: config.defaultModel,
      availableModels: AVAILABLE_GEMINI_MODELS,
      mcp: mcpManager.getStatus(),
      rag: ragService.getHealth(),
    });
  });

  app.use(
    '/api/chat',
    createChatRouter({ getConfig, mcpManager, ragService, createModel: dependencies.createModel }),
  );
  app.use('/api/mcp', createMcpRouter(mcpManager));
  app.use('/api/instances', createInstancesRouter(config.samplesDir));

  // En modo Electron / producción, sirve el bundle estático del front web
  if (config.staticDir && fs.existsSync(config.staticDir)) {
    app.use(express.static(config.staticDir));
    app.get(/^(?!\/api\/).*/, (_req, res) => {
      res.sendFile(path.join(config.staticDir!, 'index.html'));
    });
  }

  return { app, config, mcpManager, ragService, updateRuntimeConfig };
}

export async function startGatewayServer(
  overrides: Partial<GatewayConfig> = {},
  dependencies: GatewayDependencies = {},
): Promise<{
  server: http.Server;
  url: string;
  port: number;
  runtime: GatewayRuntime;
  close: () => Promise<void>;
}> {
  const runtime = createGatewayApp(overrides, dependencies);
  await runtime.mcpManager.initIfConfigured();

  const server = http.createServer(runtime.app);

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(runtime.config.port, runtime.config.host, () => {
      server.off('error', reject);
      resolve();
    });
  });

  const address = server.address();
  const actualPort =
    typeof address === 'object' && address ? address.port : runtime.config.port;
  const url = `http://${runtime.config.host}:${actualPort}`;

  const close = async () => {
    await runtime.mcpManager.disconnect();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  };

  return { server, url, port: actualPort, runtime, close };
}
