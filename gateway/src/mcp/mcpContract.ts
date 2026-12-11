import { z } from 'zod';

/**
 * Contrato de referencia para el servidor MCP de KM-GA que entregará Jordan.
 * Se utiliza para validar sugerencias de configuración desde el asistente incluso
 * antes de que el servidor MCP esté conectado, y sirve como documentación viva.
 */
export const KmGaParamsSchema = z.object({
  stopCriterion: z
    .object({
      type: z.enum(['generations', 'time_seconds', 'stagnation']),
      value: z.number().positive(),
    })
    .optional()
    .describe('Criterio de parada del algoritmo KM-GA'),
  kmeansInitRatio: z
    .number()
    .min(0)
    .max(100)
    .optional()
    .describe(
      'Porcentaje de la población inicial generada con K-Means frente a aleatoria (0-100)',
    ),
  populationSize: z
    .number()
    .int()
    .positive()
    .optional()
    .describe('Tamaño de la población del algoritmo genético'),
  mutationRate: z
    .number()
    .min(0)
    .max(1)
    .optional()
    .describe('Tasa de mutación (0.0 a 1.0)'),
  crossoverRate: z
    .number()
    .min(0)
    .max(1)
    .optional()
    .describe('Tasa de cruce (0.0 a 1.0)'),
  selectionStrategy: z
    .string()
    .optional()
    .describe('Estrategia de selección (ej. torneo, ruleta)'),
  replacementStrategy: z
    .string()
    .optional()
    .describe('Estrategia de reemplazo (ej. elitista, generacional)'),
  seed: z.number().int().optional().describe('Semilla aleatoria para reproducibilidad'),
});

export type ValidatedKmGaParams = z.infer<typeof KmGaParamsSchema>;
