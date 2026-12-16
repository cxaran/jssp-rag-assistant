import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import { parseJsspInstance } from '@jssp/shared';

export function createInstancesRouter(samplesDir: string) {
  const router = Router();

  router.get('/samples', (_req, res) => {
    if (!fs.existsSync(samplesDir)) {
      res.json({ samples: [] });
      return;
    }

    const findInstanceFiles = (directory: string): string[] =>
      fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
        const fullPath = path.join(directory, entry.name);
        if (entry.isDirectory()) {
          return findInstanceFiles(fullPath);
        }
        if (entry.isFile() && /\.txt$/i.test(entry.name)) {
          return [
            path.relative(samplesDir, fullPath).split(path.sep).join('/'),
          ];
        }
        return [];
      });

    const files = findInstanceFiles(samplesDir).sort();

    const samples = files
      .map((filename) => {
        const fullPath = path.join(samplesDir, ...filename.split('/'));
        const raw = fs.readFileSync(fullPath, 'utf-8');
        const parsed = parseJsspInstance(raw, filename);
        if (!parsed.ok || !parsed.instance) return null;
        return {
          filename,
          numJobs: parsed.instance.numJobs,
          numMachines: parsed.instance.numMachines,
          trivialLowerBound: parsed.instance.metrics.trivialLowerBound,
          rawText: raw,
          instance: { ...parsed.instance, catalogPath: filename },
        };
      })
      .filter(Boolean);

    res.json({ samples });
  });

  router.post('/parse', (req, res) => {
    const { rawText, name } = req.body as { rawText?: string; name?: string };
    const result = parseJsspInstance(rawText ?? '', name || 'instancia.txt');
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.json(result);
  });

  return router;
}
