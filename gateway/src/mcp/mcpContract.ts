import { z } from 'zod';
import type { KmGaParams } from '@jssp/shared';

const percent = () => z.number().int().min(0).max(100);

export const KMGA_VARIANTS = ['AGS-ORIG', 'AGS-ORIG-KM', 'AGS-OPU', 'AGS-OPU-KM'] as const;
export const KMGA_MIXES = ['A', 'B', 'C', 'D'] as const;

/**
 * Parámetros de una corrida de KM-GA.
 *
 * Los nombres y los rangos son los de la herramienta `kmga_start_run` del servidor MCP,
 * que a su vez son los de la clase `Config` del laboratorio. Hay un solo vocabulario:
 * lo que se valida aquí se puede enviar al servidor tal cual. El servidor es quien
 * decide en último término; este esquema solo adelanta los errores más comunes.
 */
export const KmGaParamsSchema = z.object({
  variant: z
    .enum(KMGA_VARIANTS)
    .optional()
    .describe('Variante del algoritmo. Las terminadas en -KM inicializan la población con K-Means'),
  mix: z
    .enum(KMGA_MIXES)
    .optional()
    .describe('Mezcla de la población inicial. Sin -KM solo se admite A'),
  n: z.number().int().min(4).optional().describe('Tamaño de la población: entero par, mínimo 4'),
  g: z.number().int().min(1).optional().describe('Número de generaciones'),
  seed: z.number().int().min(0).optional().describe('Semilla maestra'),
  replica: z.number().int().min(0).optional().describe('Índice de réplica'),
  cutoff: z.number().positive().optional().describe('Corte de evaluación, en segundos'),
  timeout: z.number().positive().optional().describe('Límite externo, en segundos'),
  stop_at_cutoff: z.boolean().optional().describe('Detener la corrida al llegar al corte'),
  backend: z.enum(['cpu', 'auto', 'gpu']).optional().describe('Dónde se evalúa la población'),
  crossover_percent: percent().optional().describe('Porcentaje de la población renovado por cruce'),
  tournament_size: z.number().int().min(1).optional().describe('Participantes por torneo, de 1 a n'),
  elite_count: z.number().int().min(0).optional().describe('Individuos que pasan intactos, de 0 a n'),
  inversion_percent: percent().optional().describe('Probabilidad de que una mutación sea por inversión'),
  mutation_p1: percent().optional().describe('Porcentaje de mutación del primer tramo'),
  mutation_p2: percent().optional().describe('Porcentaje de mutación del segundo tramo'),
  mutation_p3: percent().optional().describe('Porcentaje de mutación del tercer tramo'),
  mutation_p4: percent().optional().describe('Porcentaje de mutación del último tramo'),
  mutation_b1: percent().optional().describe('Primera frontera de mutación, en % de g'),
  mutation_b2: percent().optional().describe('Segunda frontera de mutación, en % de g'),
  mutation_b3: percent().optional().describe('Tercera frontera de mutación, en % de g'),
  heuristic_percent: z
    .number()
    .int()
    .min(-1)
    .max(100)
    .optional()
    .describe('Porcentaje de individuos iniciales informados; -1 conserva las cuotas de la mezcla'),
  init_perturb_percent: percent().optional().describe('Probabilidad de perturbar cada individuo informado'),
  init_inversion_percent: percent().optional().describe('Probabilidad de que esa perturbación sea inversión'),
  k: z.number().int().min(1).optional().describe('Número de grupos de K-Means'),
  restarts: z.number().int().min(1).optional().describe('Reinicios de K-Means'),
  km_init: z.enum(['random', 'k-means++']).optional().describe('Inicialización de centroides'),
});

export type ValidatedKmGaParams = z.infer<typeof KmGaParamsSchema>;

/** Valores por omisión del laboratorio, necesarios para comprobar reglas entre parámetros. */
const DEFAULTS = {
  variant: 'AGS-OPU',
  mix: 'A',
  n: 100,
  mutation_b1: 25,
  mutation_b2: 50,
  mutation_b3: 60,
} as const;

/**
 * Reglas que relacionan varios parámetros. Devuelve una lista de errores legibles;
 * vacía si la configuración es admisible.
 */
export function validateKmGaParams(params: KmGaParams): string[] {
  const errors: string[] = [];
  const variant = params.variant ?? DEFAULTS.variant;
  const mix = params.mix ?? DEFAULTS.mix;
  const n = params.n ?? DEFAULTS.n;

  if (n % 2 !== 0) {
    errors.push(`n debe ser par (se recibió ${n}).`);
  }
  if (!variant.endsWith('-KM') && mix !== 'A') {
    errors.push(`La variante ${variant} no usa K-Means y solo admite la mezcla A (se recibió ${mix}).`);
  }
  const b1 = params.mutation_b1 ?? DEFAULTS.mutation_b1;
  const b2 = params.mutation_b2 ?? DEFAULTS.mutation_b2;
  const b3 = params.mutation_b3 ?? DEFAULTS.mutation_b3;
  if (!(b1 < b2 && b2 < b3)) {
    errors.push(`Las fronteras de mutación deben cumplir b1 < b2 < b3 (se recibió ${b1}, ${b2}, ${b3}).`);
  }
  if (params.tournament_size !== undefined && params.tournament_size > n) {
    errors.push(`tournament_size (${params.tournament_size}) no puede superar n (${n}).`);
  }
  if (params.elite_count !== undefined && params.elite_count > n) {
    errors.push(`elite_count (${params.elite_count}) no puede superar n (${n}).`);
  }
  return errors;
}
