import { useId, useState } from 'react';
import { validateKmGaParams, type JsspInstance, type KmGaParams } from '@jssp/shared';
import './run-form.css';

type Props = {
  instance: JsspInstance;
  initial?: KmGaParams;
  busy: boolean;
  canRun: boolean;
  onRun: (params: KmGaParams) => void;
  onClose: () => void;
  onConnect: () => void;
};
type NumericKey = {
  [K in keyof Required<KmGaParams>]: Required<KmGaParams>[K] extends number ? K : never;
}[keyof KmGaParams];
type Field = {
  key: NumericKey;
  label: string;
  min: number;
  max?: number;
  required?: boolean;
  decimal?: boolean;
  fallback?: number;
};
const mainFields: Field[] = [
  { key: 'n', label: 'Población', min: 4, max: 1000000, required: true },
  { key: 'g', label: 'Generaciones', min: 1, max: 2147483647, required: true },
  { key: 'seed', label: 'Semilla', min: 0, required: true },
];
const budgetFields: Field[] = [
  { key: 'cutoff', label: 'Corte de evaluación (s)', min: 0, decimal: true, fallback: 600 },
  { key: 'timeout', label: 'Tiempo límite (s)', min: 0, decimal: true, fallback: 3600 },
];
const advancedFields: Field[] = [
  { key: 'replica', label: 'Índice de réplica', min: 0, fallback: 0 },
  { key: 'tournament_size', label: 'Tamaño del torneo', min: 1, fallback: 3 },
  { key: 'elite_count', label: 'Individuos élite', min: 0, fallback: 1 },
  { key: 'crossover_percent', label: 'Cruce (%)', min: 0, max: 100, fallback: 95 },
  { key: 'inversion_percent', label: 'Mutación por inversión (%)', min: 0, max: 100, fallback: 50 },
  { key: 'mutation_p1', label: 'Mutación, etapa 1 (%)', min: 0, max: 100, fallback: 2 },
  { key: 'mutation_p2', label: 'Mutación, etapa 2 (%)', min: 0, max: 100, fallback: 3 },
  { key: 'mutation_p3', label: 'Mutación, etapa 3 (%)', min: 0, max: 100, fallback: 4 },
  { key: 'mutation_p4', label: 'Mutación, etapa 4 (%)', min: 0, max: 100, fallback: 5 },
  { key: 'mutation_b1', label: 'Fin de etapa 1 (%)', min: 0, max: 100, fallback: 25 },
  { key: 'mutation_b2', label: 'Fin de etapa 2 (%)', min: 0, max: 100, fallback: 50 },
  { key: 'mutation_b3', label: 'Fin de etapa 3 (%)', min: 0, max: 100, fallback: 60 },
  {
    key: 'heuristic_percent',
    label: 'Población informada (%, −1 = mezcla)',
    min: -1,
    max: 100,
    fallback: -1,
  },
  { key: 'init_perturb_percent', label: 'Perturbación inicial (%)', min: 0, max: 100, fallback: 50 },
  { key: 'init_inversion_percent', label: 'Inversión inicial (%)', min: 0, max: 100, fallback: 50 },
  { key: 'k', label: 'Grupos de K-Means', min: 1, fallback: 3 },
  { key: 'restarts', label: 'Reinicios de K-Means', min: 1, fallback: 10 },
];
const allFields = [...mainFields, ...budgetFields, ...advancedFields];
const variants = ['AGS-ORIG', 'AGS-ORIG-KM', 'AGS-OPU', 'AGS-OPU-KM'] as const;
const mixes = {
  A: 'A · Aleatoria',
  B: 'B · 70 % informado',
  C: 'C · 80 % informado',
  D: 'D · Cuatro reglas',
};

// FormView from MediCopilot's GeneratedUi.tsx (f606a55): seed a local editable
// draft from the proposed fields, render by field type, and submit explicitly.
export function RunForm({ instance, initial, busy, canRun, onRun, onClose, onConnect }: Props) {
  const titleId = useId();
  const [draft, setDraft] = useState<Partial<Record<keyof KmGaParams, string>>>(() => {
    const variant = initial?.variant ?? 'AGS-OPU-KM';
    const values: KmGaParams = {
      n: 100,
      g: 500,
      seed: 1,
      backend: 'cpu',
      variant,
      mix: variant.endsWith('-KM') ? 'D' : 'A',
      ...initial,
    };
    return Object.fromEntries(
      Object.entries(values)
        .filter(([, value]) => value !== undefined)
        .map(([key, value]) => [key, String(value)]),
    );
  });
  const update = (key: keyof KmGaParams, value: string) => setDraft((prev) => ({ ...prev, [key]: value }));
  const params: KmGaParams = {
    variant: draft.variant as KmGaParams['variant'],
    mix: draft.mix as KmGaParams['mix'],
    backend: draft.backend as KmGaParams['backend'],
  };
  if (draft.km_init) params.km_init = draft.km_init as KmGaParams['km_init'];
  if (draft.stop_at_cutoff !== undefined) params.stop_at_cutoff = draft.stop_at_cutoff === 'true';

  const errors: string[] = [];
  for (const field of allFields) {
    const text = draft[field.key]?.trim();
    if (!text) {
      if (field.required) errors.push(`Indica un valor en «${field.label}».`);
      continue;
    }
    const number = Number(text);
    if (!Number.isFinite(number) || (!field.decimal && !Number.isSafeInteger(number))) {
      errors.push(`«${field.label}» requiere ${field.decimal ? 'un número finito' : 'un entero exacto'}.`);
      continue;
    }
    if (field.decimal ? number <= 0 : number < field.min) {
      errors.push(`«${field.label}» debe ser ${field.decimal ? 'mayor que cero' : 'al menos ' + field.min}.`);
    }
    if (field.max !== undefined && number > field.max)
      errors.push(`«${field.label}» admite como máximo ${field.max}.`);
    params[field.key] = number;
  }
  errors.push(...validateKmGaParams(params));
  if (instance.numJobs < 4)
    errors.push('El algoritmo genético necesita una instancia con al menos cuatro trabajos.');
  if (
    draft.variant?.startsWith('AGS-ORIG') &&
    instance.jobs.some(
      (job) => new Set(job.operations.map((op) => op.machine)).size !== job.operations.length,
    )
  ) {
    errors.push('Esta instancia repite máquinas en una ruta. Elige una variante AGS-OPU.');
  }

  const numberInput = (field: Field) => (
    <label key={field.key}>
      <span>{field.label}</span>
      <input
        type="number"
        className="input"
        value={draft[field.key] ?? ''}
        onChange={(e) => update(field.key, e.target.value)}
        required={field.required}
        min={field.min}
        max={field.max}
        step={field.decimal ? 'any' : field.key === 'n' ? 2 : 1}
        placeholder={field.fallback !== undefined ? String(field.fallback) : undefined}
      />
    </label>
  );
  return (
    <form className="run-form" aria-labelledby={titleId} onSubmit={(e) => e.preventDefault()}>
      <div className="run-form-heading">
        <div>
          <h3 id={titleId}>Preparar corrida</h3>
          <p>
            {instance.name} · {instance.numJobs} trabajos × {instance.numMachines} máquinas
          </p>
        </div>
        <button type="button" className="run-form-close" aria-label="Cerrar formulario" onClick={onClose}>
          ×
        </button>
      </div>
      <fieldset disabled={busy} className="run-form-fields">
        <div className="run-form-grid">
          <label>
            <span>Variante</span>
            <select
              className="select"
              value={draft.variant}
              onChange={(e) => {
                const variant = e.target.value;
                setDraft((prev) => ({ ...prev, variant, mix: variant.endsWith('-KM') ? prev.mix : 'A' }));
              }}
            >
              {variants.map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </label>
          <label>
            <span>Mezcla inicial</span>
            <select className="select" value={draft.mix} onChange={(e) => update('mix', e.target.value)}>
              {Object.entries(mixes).map(([id, label]) => (
                <option key={id} value={id} disabled={id !== 'A' && !draft.variant?.endsWith('-KM')}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span>Motor de cálculo</span>
            <select
              className="select"
              value={draft.backend}
              onChange={(e) => update('backend', e.target.value)}
            >
              <option value="cpu">CPU</option>
              <option value="gpu">GPU</option>
              <option value="auto">Automático</option>
            </select>
          </label>
          {mainFields.map(numberInput)}
        </div>
        <details className="run-form-details">
          <summary>Presupuesto y parámetros avanzados</summary>
          <p className="run-form-hint">Los campos opcionales vacíos usan los valores del optimizador.</p>
          <div className="run-form-grid">
            {budgetFields.map(numberInput)}
            <label className="run-form-check">
              <input
                type="checkbox"
                checked={draft.stop_at_cutoff === 'true'}
                onChange={(e) => update('stop_at_cutoff', String(e.target.checked))}
              />
              Detener al llegar al corte
            </label>
            {advancedFields.map(numberInput)}
            <label>
              <span>Centroides iniciales</span>
              <select
                className="select"
                value={draft.km_init ?? ''}
                onChange={(e) => update('km_init', e.target.value)}
              >
                <option value="">Por omisión (k-means++)</option>
                <option value="random">Aleatorios</option>
                <option value="k-means++">k-means++</option>
              </select>
            </label>
          </div>
        </details>
        <details className="run-form-details">
          <summary>Ver parámetros que se enviarán</summary>
          <pre>{JSON.stringify(params, null, 2)}</pre>
        </details>
      </fieldset>
      {errors.length > 0 && (
        <ul className="run-form-errors" aria-live="polite">
          {errors.map((message) => (
            <li key={message}>{message}</li>
          ))}
        </ul>
      )}
      <div className="run-form-actions">
        <span role="status">
          {busy ? 'Hay una corrida en curso.' : !canRun ? 'Conecta el optimizador para ejecutar.' : ''}
        </span>
        {!canRun && (
          <button type="button" className="b" disabled={busy} onClick={onConnect}>
            Conectar MCP
          </button>
        )}
        <button
          type="button"
          className="primary"
          disabled={busy || !canRun || errors.length > 0}
          onClick={() => {
            if (!busy && canRun && !errors.length) onRun(params);
          }}
        >
          Ejecutar corrida
        </button>
      </div>
    </form>
  );
}
