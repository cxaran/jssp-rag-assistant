import type { KmGaParams } from './types.js';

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
