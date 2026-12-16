import { useId, useMemo, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import type { LabResult } from './types';
import { percent } from './client';
import './results.css';

type View = 'gantt' | 'line' | 'compare';
type Operation = NonNullable<LabResult['schedule']>['operations'][number];
type Props = {
  result: LabResult;
  comparison?: LabResult;
  onCompare: () => void;
  onOpen: (handle: string) => void;
  tab: View;
  onTab: (tab: View) => void;
};

const colors = [
  '#6654cd',
  '#138778',
  '#d88334',
  '#4279c8',
  '#be537f',
  '#688336',
  '#987245',
  '#825f9d',
  '#388caa',
  '#b45542',
];
const views = [
  { id: 'gantt', label: 'Horario' },
  { id: 'line', label: 'Convergencia' },
  { id: 'compare', label: 'Comparar' },
] as const;
const icons = {
  gantt: 'M3 4v16h18M7 6h7M12 11h8M7 16h4',
  line: 'M3 4v16h18M6 8l4 4 3-2 7 6',
  compare: 'M4 7h16l-4-4M20 17H4l4 4',
  download: 'M12 3v12M7 10l5 5 5-5M4 15v5h16v-5',
  check: 'M4 12l5 5L20 6',
};
const numeric = new Intl.NumberFormat('es-MX', { maximumFractionDigits: 2 });
const format = (value: number | null | undefined) =>
  typeof value === 'number' && Number.isFinite(value) ? numeric.format(value) : '—';
const colorFor = (job: number) => colors[(job - 1) % colors.length];
const shortId = (run: LabResult) => run.run_handle.slice(0, 8);
const runLabel = (run: LabResult) =>
  [run.config.variant, run.config.mix].filter(Boolean).join(' · ') || shortId(run);
const colorStyle = (color: string): CSSProperties => ({ '--operation-color': color }) as CSSProperties;

function Icon({ name }: { name: keyof typeof icons }) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={icons[name]} />
    </svg>
  );
}

function Footer({ children }: { children: ReactNode }) {
  return (
    <div className="result-foot" role="status">
      {children}
    </div>
  );
}

function collectCsv(view: View, run: LabResult, other?: LabResult): (string | number | null | undefined)[][] {
  if (view === 'gantt') {
    return [
      ['trabajo', 'operacion', 'maquina', 'inicio', 'fin'],
      ...(run.schedule?.operations ?? []).map((op) => [op.job_id, op.step, op.machine, op.start, op.end]),
    ];
  }
  const runs = other ? [run, other] : [run];
  if (view === 'line') {
    return [
      ['run_handle', 'generacion', 'mejor_cmax', 'ultima_generacion_observada'],
      ...runs.flatMap((item) =>
        item.improvements.map((point) => [
          item.run_handle,
          point.generation,
          point.best,
          item.last_generation,
        ]),
      ),
    ];
  }
  return [
    [
      'run_handle',
      'instancia',
      'huella',
      'variante',
      'mezcla',
      'poblacion',
      'generaciones',
      'semilla',
      'cmax',
      'referencia',
      'tipo_referencia',
      'brecha_porcentaje',
    ],
    ...runs.map((item) => [
      item.run_handle,
      item.instance,
      item.logical_sha256,
      String(item.config.variant ?? ''),
      String(item.config.mix ?? ''),
      String(item.config.n ?? ''),
      String(item.config.g ?? ''),
      String(item.config.seed ?? ''),
      item.final?.makespan,
      item.reference?.value,
      item.reference?.kind,
      item.gap_reference_percent,
    ]),
  ];
}

export function downloadCsv(view: View, run: LabResult, other?: LabResult) {
  const rows = collectCsv(view, run, other);
  const csv = rows
    .map((row) =>
      row
        .map((cell) => {
          const value = String(cell ?? '');
          const safe = typeof cell === 'string' && /^[=+@\-\t\r]/.test(value) ? "'" + value : value;
          return '"' + safe.replaceAll('"', '""') + '"';
        })
        .join(','),
    )
    .join('\r\n');
  const url = URL.createObjectURL(new Blob(['\ufeff', csv], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `${shortId(run)}-${view}.csv`;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function Gantt({ run }: { run: LabResult }) {
  const [job, setJob] = useState<number | null>(null);
  const [operation, setOperation] = useState<Operation | null>(null);
  const rows = useMemo(() => {
    const byMachine = new Map<number, Operation[]>();
    const byJob = new Map<number, Operation[]>();
    for (const op of run.schedule?.operations ?? []) {
      if (!byMachine.has(op.machine)) byMachine.set(op.machine, []);
      if (!byJob.has(op.job_id)) byJob.set(op.job_id, []);
      byMachine.get(op.machine)!.push(op);
      byJob.get(op.job_id)!.push(op);
    }
    for (const operations of byJob.values()) operations.sort((a, b) => a.step - b.step);
    return {
      byJob,
      machines: [...byMachine].sort(([a], [b]) => a - b),
      jobs: [...byJob.keys()].sort((a, b) => a - b),
    };
  }, [run.schedule]);

  const ops = run.schedule?.operations ?? [];
  if (!ops.length)
    return <div className="result-empty">Esta corrida no contiene operaciones de horario para mostrar.</div>;
  const end = ops.reduce((last, op) => Math.max(last, op.end), run.final?.makespan ?? 0);
  const extent = Math.max(end, 1);
  const ticks = Math.max(1, Math.min(5, Math.floor(end)));
  const route = job ? rows.byJob.get(job) : undefined;
  const detail = operation
    ? `J${operation.job_id} · Operación ${operation.step} en M${operation.machine} · Inicio ${operation.start} · Fin ${operation.end} · Duración ${operation.end - operation.start}`
    : route
      ? `J${job} · ${route.map((op) => 'M' + op.machine).join(' → ')} · Termina en ${route.at(-1)!.end}`
      : `${format(ops.length)} operaciones. Selecciona un trabajo para ver su recorrido.`;
  function toggleJob(id: number | null) {
    setJob(id === job ? null : id);
    setOperation(null);
  }
  return (
    <>
      <div className="result-body">
        <div className="result-axis" aria-hidden="true">
          <span className="result-machine" />
          <div className="result-scale">
            {Array.from({ length: end ? ticks + 1 : 1 }, (_, index) => (
              <span key={index} style={{ left: `${(100 * index) / ticks}%` }}>
                {format((index * end) / ticks)}
              </span>
            ))}
          </div>
        </div>
        <div
          className={`result-tracks${rows.machines.length > 7 ? ' result-dense' : ''}`}
          aria-label="Horario por máquina"
        >
          {rows.machines.map(([machine, machineOps]) => (
            <div className="result-row" key={machine}>
              <span className="result-machine">M{machine}</span>
              <div className="result-track">
                {machineOps.map((op) => {
                  const width = (100 * (op.end - op.start)) / extent;
                  const label = `J${op.job_id}, operación ${op.step}, M${machine}, de ${op.start} a ${op.end}`;
                  return (
                    <button
                      type="button"
                      key={`${op.job_id}-${op.step}`}
                      title={label}
                      aria-label={label}
                      aria-pressed={operation === op}
                      className={`result-block${job !== null && job !== op.job_id ? ' result-dim' : ''}`}
                      style={{
                        ...colorStyle(colorFor(op.job_id)),
                        left: `${(100 * op.start) / extent}%`,
                        width: `${width}%`,
                      }}
                      onClick={() => {
                        setJob(op.job_id);
                        setOperation(op);
                      }}
                    >
                      {width >= 4.4 && <span>J{op.job_id}</span>}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
        {rows.jobs.length <= 24 ? (
          <div className="result-legend" aria-label="Resaltar trabajo">
            {rows.jobs.map((id) => (
              <button
                type="button"
                key={id}
                aria-pressed={job === id}
                className={job !== null && id !== job ? 'result-dim' : ''}
                title={`Resaltar recorrido de J${id}`}
                style={colorStyle(colorFor(id))}
                onClick={() => toggleJob(id)}
              >
                <i className="result-key" />J{id}
              </button>
            ))}
          </div>
        ) : (
          <label className="result-filter">
            Resaltar trabajo{' '}
            <select
              value={job ?? ''}
              onChange={(e) => toggleJob(e.target.value ? Number(e.target.value) : null)}
            >
              <option value="">Todos</option>
              {rows.jobs.map((id) => (
                <option value={id} key={id}>
                  J{id}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      <Footer>{detail}</Footer>
    </>
  );
}

// Adapted from MediCopilot's GeneratedUi.tsx / LineChartView (f606a55):
// responsive SVG, shared padded scale, grid and series legend. Here x is an actual
// generation and each incumbent lasts until the next improvement, so lines are steps.
function Convergence({ run, other }: { run: LabResult; other?: LabResult }) {
  const series = (other ? [run, other] : [run]).filter((item) => item.improvements.length);
  if (!series.length)
    return <div className="result-empty">La corrida no registró valores de convergencia.</div>;
  const W = 630,
    H = 230;
  const [left, right, top, bottom] = [49, W - 22, 16, H - 41];
  const points = series.flatMap((item) => item.improvements);
  const low = points.reduce((value, p) => Math.min(value, p.best), run.reference?.value ?? Infinity);
  const high = points.reduce((value, p) => Math.max(value, p.best), run.reference?.value ?? -Infinity);
  const pad = Math.max(0.5, (high - low) * 0.08);
  const min = Math.max(0, low - pad),
    max = high + pad;
  const lastOf = (item: LabResult) =>
    Math.max(item.last_generation ?? 0, item.improvements.at(-1)!.generation);
  const last = Math.max(...series.map(lastOf));
  const x = (g: number) => left + (g / Math.max(1, last)) * (right - left);
  const y = (v: number) => bottom - ((v - min) / (max - min)) * (bottom - top);
  const yTicks = [...new Set(Array.from({ length: 5 }, (_, i) => Math.round(low + ((high - low) * i) / 4)))];
  const xTicks = [...new Set(Array.from({ length: 6 }, (_, i) => Math.round((last * i) / 5)))];
  return (
    <>
      <div className="result-body">
        <div className="result-line-title">
          <strong>Mejor Cmax por generación</strong>
          <span>Menor es mejor</span>
        </div>
        <svg
          className="result-curve"
          viewBox={`0 0 ${W} ${H}`}
          role="img"
          aria-label={`Convergencia de ${run.instance}, ${series.length} corrida(s)`}
        >
          {yTicks.map((v) => (
            <g key={v}>
              <line x1={left} x2={right} y1={y(v)} y2={y(v)} />
              <text x={left - 8} y={y(v) + 4} textAnchor="end">
                {format(v)}
              </text>
            </g>
          ))}
          {run.reference && (
            <line
              x1={left}
              x2={right}
              y1={y(run.reference.value)}
              y2={y(run.reference.value)}
              className="result-ref-line"
            >
              <title>Referencia del catálogo · {run.reference.value}</title>
            </line>
          )}
          {xTicks.map((g) => (
            <text key={g} x={x(g)} y={bottom + 17} textAnchor="middle">
              {format(g)}
            </text>
          ))}
          <text x={(left + right) / 2} y={H - 3} textAnchor="middle">
            Generación
          </text>
          {series.map((item, i) => {
            const data = item.improvements;
            const d = data
              .map((p, j) => (j ? `H${x(p.generation)} V${y(p.best)}` : `M${x(p.generation)},${y(p.best)}`))
              .join(' ');
            return (
              <g key={item.run_handle}>
                <path
                  d={`${d} H${x(lastOf(item))}`}
                  fill="none"
                  stroke={colors[i]}
                  strokeWidth="2.6"
                  strokeLinejoin="round"
                />
                {data.map((p) => (
                  <circle key={p.generation} cx={x(p.generation)} cy={y(p.best)} r="2.5" fill={colors[i]}>
                    <title>
                      {runLabel(item)} · Generación {p.generation} · Cmax {p.best}
                    </title>
                  </circle>
                ))}
                <circle cx={x(lastOf(item))} cy={y(data.at(-1)!.best)} r="3.5" fill={colors[i]} />
              </g>
            );
          })}
        </svg>
        <div className="result-curve-legend">
          {series.map((item, i) => (
            <span key={item.run_handle} style={colorStyle(colors[i])}>
              <i className="result-key" />
              {runLabel(item)} · {shortId(item)} · {format(item.improvements.at(-1)?.best)}
            </span>
          ))}
        </div>
      </div>
      <Footer>
        <Icon name="line" />
        {run.improvements.length
          ? `La corrida seleccionada alcanzó su mejor valor en la generación ${format(run.improvements.at(-1)!.generation)}.`
          : 'La corrida seleccionada no registró mejoras.'}
      </Footer>
    </>
  );
}

function Comparison({
  run,
  other,
  onOpen,
  onCompare,
}: { run: LabResult; other?: LabResult } & Pick<Props, 'onOpen' | 'onCompare'>) {
  if (!other)
    return (
      <div className="result-empty">
        <span>Elige otra corrida factible de la misma instancia.</span>
        <button type="button" className="result-action" onClick={onCompare}>
          Seleccionar corrida
        </button>
      </div>
    );
  const runs = [run, other];
  const budgetFields = {
    n: 'población',
    g: 'generaciones',
    cutoff: 'corte',
    timeout: 'tiempo límite',
    stop_at_cutoff: 'parada al corte',
  } as const;
  const unequal = (Object.keys(budgetFields) as (keyof typeof budgetFields)[]).filter(
    (key) => run.config[key] !== other.config[key],
  );
  const sameSeed = run.config.seed != null && run.config.seed === other.config.seed;
  const delta = run.final.makespan - other.final.makespan;
  const observed =
    delta === 0
      ? 'Los dos horarios tienen el mismo Cmax.'
      : `La corrida ${shortId(delta < 0 ? run : other)} termina ${format(Math.abs(delta))} unidades antes.`;
  return (
    <>
      <div className="result-body">
        <div className="result-line-title">
          <strong>{run.instance} · Comparación de corridas</strong>
          <button type="button" className="result-action" onClick={onCompare}>
            Cambiar corrida
          </button>
        </div>
        <div className="result-table-wrap">
          <table className="result-table">
            <thead>
              <tr>
                <th>Configuración</th>
                <th>Cmax</th>
                <th>Brecha</th>
                <th>Horario</th>
              </tr>
            </thead>
            <tbody>
              {runs.map((item) => (
                <tr key={item.run_handle}>
                  <td>
                    {runLabel(item)}
                    <small>
                      {shortId(item)} · Semilla {String(item.config.seed ?? '—')}
                    </small>
                  </td>
                  <td
                    className={
                      item.final.makespan === Math.min(run.final.makespan, other.final.makespan)
                        ? 'result-best'
                        : undefined
                    }
                  >
                    {format(item.final.makespan)}
                  </td>
                  <td>{item.gap_reference_percent != null ? percent(item.gap_reference_percent) : '—'}</td>
                  <td>
                    <button
                      type="button"
                      className="result-action"
                      aria-label={`Abrir horario ${shortId(item)}`}
                      onClick={() => onOpen(item.run_handle)}
                    >
                      Abrir
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {unequal.length > 0 && (
          <p className="result-warning">
            Los presupuestos configurados difieren en {unequal.map((key) => budgetFields[key]).join(', ')}.
          </p>
        )}
        <p className="result-note">
          {observed}{' '}
          {sameSeed
            ? 'Ambas corridas usan la misma semilla maestra.'
            : 'Se muestran dos ejecuciones individuales.'}{' '}
          Para evaluar la estabilidad de las configuraciones, compara varias réplicas por configuración.
        </p>
      </div>
      <Footer>
        <Icon name="check" />
        Misma instancia verificada por huella lógica · Dos resultados finales.
      </Footer>
    </>
  );
}

export function ResultCard({ result, comparison, onCompare, onOpen, tab, onTab }: Props) {
  const groupId = useId();
  const other =
    comparison &&
    result.logical_sha256 &&
    result.logical_sha256 === comparison.logical_sha256 &&
    result.run_handle !== comparison.run_handle &&
    result.feasible &&
    comparison.feasible &&
    Number.isFinite(result.final?.makespan) &&
    Number.isFinite(comparison.final?.makespan)
      ? comparison
      : undefined;
  const allowDownload =
    tab === 'gantt'
      ? Boolean(result.schedule?.operations.length)
      : tab === 'line'
        ? Boolean(result.improvements.length || other?.improvements.length)
        : Boolean(other);
  function moveTab(e: KeyboardEvent<HTMLButtonElement>, index: number) {
    const direction = { ArrowRight: (index + 1) % 3, ArrowLeft: (index + 2) % 3, Home: 0, End: 2 }[e.key];
    if (direction === undefined) return;
    e.preventDefault();
    const next = views[direction].id;
    onTab(next);
    document.getElementById(`${groupId}-${next}`)?.focus();
  }
  return (
    <section className="result-card" aria-label="Resultado del optimizador">
      <div className="result-toolbar">
        <div className="result-tabs" role="tablist" aria-label="Vistas del resultado">
          {views.map((v, i) => (
            <button
              type="button"
              key={v.id}
              id={`${groupId}-${v.id}`}
              role="tab"
              aria-selected={v.id === tab}
              tabIndex={v.id === tab ? 0 : -1}
              aria-controls={`${groupId}-panel`}
              onKeyDown={(e) => moveTab(e, i)}
              onClick={() => onTab(v.id)}
            >
              <Icon name={v.id} />
              {v.label}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="result-download"
          onClick={() => downloadCsv(tab, result, other)}
          disabled={!allowDownload}
          aria-label="Descargar CSV"
          title="Descargar CSV"
        >
          <Icon name="download" />
        </button>
      </div>
      <div role="tabpanel" id={`${groupId}-panel`} aria-labelledby={`${groupId}-${tab}`}>
        {tab === 'gantt' && <Gantt key={result.run_handle} run={result} />}
        {tab === 'line' && <Convergence run={result} other={other} />}
        {tab === 'compare' && <Comparison run={result} other={other} onCompare={onCompare} onOpen={onOpen} />}
      </div>
    </section>
  );
}
