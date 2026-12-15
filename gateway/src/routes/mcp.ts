import { Router } from 'express';
import type { McpConnectionConfig } from '@jssp/shared';
import type { McpClientManager } from '../mcp/mcpManager.js';

export function createMcpRouter(mcpManager: McpClientManager) {
  const router = Router();

  router.get('/status', (_req, res) => {
    res.json(mcpManager.getStatus());
  });

  router.post('/connect', async (req, res) => {
    const config = req.body as McpConnectionConfig;
    if (!config || !config.transport) {
      res.status(400).json({
        error: 'Se requiere `transport` ("http" | "sse" | "stdio" | "none").',
      });
      return;
    }

    try {
      const status = await mcpManager.connect(config);
      res.json(status);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : String(err),
        status: mcpManager.getStatus(),
      });
    }
  });

  router.post('/disconnect', async (_req, res) => {
    await mcpManager.disconnect();
    res.json(mcpManager.getStatus());
  });

  return router;
}
