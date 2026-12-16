import { Router } from 'express';
import { existsSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { McpConnectionConfig } from '@jssp/shared';
import type { McpClientManager } from '../mcp/mcpManager.js';

export function createMcpRouter(mcpManager: McpClientManager) {
  const router = Router();

  router.get('/status', (_req, res) => {
    res.json(mcpManager.getStatus());
  });

  router.post('/local', async (req, res) => {
    if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress ?? '')) {
      res.status(403).json({ error: 'La conexión integrada requiere un cliente local.' });
      return;
    }
    const script = process.env.KMGA_MCP_SCRIPT ?? fileURLToPath(new URL('../../../mcp_server/run_server.py', import.meta.url));
    if (!isAbsolute(script) || !existsSync(script)) {
      res.status(503).json({ error: 'Esta instalación no incluye el servidor MCP de KM-GA.' });
      return;
    }
    try {
      const windows = process.platform === 'win32';
      const status = await mcpManager.connectLocal({
        transport: 'stdio', command: windows ? 'py' : 'python3', args: windows ? ['-3.11', script] : [script],
      });
      res.json(status);
    } catch {
      res.status(502).json({
        error: 'No se pudo iniciar KM-GA. Comprueba Python, las dependencias del MCP y la ruta del laboratorio.',
      });
    }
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
