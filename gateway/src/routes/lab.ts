import { Router } from 'express';
import { bindInstance, isRecord, LabContext, LabError, LAB_TOOLS, type LabClient } from '../mcp/labContext.js';

export function createLabRouter(mcp: LabClient, samplesDir: string) {
  const router = Router();
  router.post('/:tool', async (req, res) => {
    try {
      const name = req.params.tool;
      if (!LAB_TOOLS.has(name)) throw new LabError(404, 'Herramienta de laboratorio desconocida.');
      if (!isRecord(req.body) || !isRecord(req.body.args)) throw new LabError(400, 'Se requiere un objeto args.');
      const lab = new LabContext(mcp, bindInstance(req.body.instance, samplesDir));
      res.json(await lab.call(name, req.body.args));
    } catch (error) {
      res.status(error instanceof LabError ? error.status : 502).json({
        error: error instanceof Error ? error.message : 'Falló la consulta al laboratorio.',
      });
    }
  });
  return router;
}
