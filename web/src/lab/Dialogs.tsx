import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { ArrowRight, BookOpen, FileSearch, Search, X } from 'lucide-react';
import { errorText, type Knowledge, type LabApi } from './client';
import type { RunRecord } from './types';
import { RichText } from './RichText';

export function Dialog({
  title,
  children,
  close,
}: {
  title: string;
  children: ReactNode;
  close: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const heading = useId();
  useEffect(() => {
    const element = ref.current!;
    element.showModal();
    return () => element.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby={heading}
      onCancel={close}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <header className="head">
        <h2 id={heading}>{title}</h2>
        <span className="grow" />
        <button className="icon" onClick={close} aria-label="Cerrar">
          <X size={17} />
        </button>
      </header>
      <section>{children}</section>
    </dialog>
  );
}
export function KnowledgeSearch({
  api,
  initial = 'Mezcla de la población inicial',
  close,
}: {
  api: LabApi;
  initial?: string;
  close: () => void;
}) {
  const [text, setText] = useState(initial);
  const [query, setQuery] = useState(initial);
  const [results, setResults] = useState<Knowledge[]>();
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    setResults(undefined);
    setError('');
    api
      .knowledge(query, controller.signal)
      .then((v) => setResults(v.fragments))
      .catch((e) => {
        if (!controller.signal.aborted) setError(errorText(e));
      });
    return () => controller.abort();
  }, [api, query]);
  return (
    <Dialog title="Base de conocimiento" close={close}>
      <form
        className="flex"
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim()) setQuery(text.trim());
        }}
      >
        <input
          className="input"
          aria-label="Consulta documental"
          required
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <button className="primary" aria-label="Consultar">
          <Search size={16} />
        </button>
      </form>
      <p className="small">Fragmentos del índice BM25 recuperados mediante MCP.</p>
      {error ? (
        <p className="alert alert-error">{error}</p>
      ) : !results ? (
        <p>Consultando…</p>
      ) : results.length === 0 ? (
        <p>No se encontraron fragmentos para esta consulta.</p>
      ) : (
        results.map((f, i) => (
          <details className="fragment" key={query + i} open={i === 0}>
            <summary>
              <BookOpen size={16} />
              {f.section}
            </summary>
            <p className="small">
              {f.source} · BM25 {f.score.toFixed(2)}
            </p>
            <div className="source-text">
              <RichText text={f.text} />
            </div>
          </details>
        ))
      )}
    </Dialog>
  );
}
export function RunRows({
  runs,
  onPick,
  current,
}: {
  runs: RunRecord[];
  onPick: (rec: RunRecord) => void;
  current?: string;
}) {
  return (
    <div className="run-list">
      {runs.map((item) => (
        <button
          className={'nav ' + (current === item.run_handle ? 'on' : '')}
          key={item.run_handle}
          onClick={() => onPick(item)}
        >
          <span className="grow">
            <b>
              {item.instance.toUpperCase()} · {item.variant} · {item.mix}
            </b>
            <small>
              n={item.n} · g={item.g} · semilla {item.seed}
            </small>
            <small>
              {item.run_handle.slice(0, 8)} · {item.origin === 'catalog' ? 'Catálogo' : 'Archivo'} ·{' '}
              {item.finished_at ? new Date(item.finished_at).toLocaleDateString('es-MX') : ''}
            </small>
          </span>
          <b>Cmax {item.makespan}</b>
          <ArrowRight size={15} />
        </button>
      ))}
    </div>
  );
}
export function AllRuns({
  api,
  close,
  onPick,
  similar,
}: {
  api: LabApi;
  close: () => void;
  onPick: (rec: RunRecord) => void;
  similar?: { jobs: number; machines: number; logical_sha256: string };
}) {
  const [data, setData] = useState<RunRecord[]>();
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');
  const [count, setCount] = useState(0);
  const jobs = similar?.jobs,
    machines = similar?.machines,
    hash = similar?.logical_sha256;
  useEffect(() => {
    const c = new AbortController();
    api
      .search(
        undefined,
        c.signal,
        jobs && machines
          ? { min_jobs: jobs, max_jobs: jobs, min_machines: machines, max_machines: machines }
          : {},
      )
      .then((v) => {
        setCount(v.matched);
        setData(v.runs.filter((item) => !hash || hash !== item.logical_sha256));
      })
      .catch((e) => {
        if (!c.signal.aborted) setError(errorText(e));
      });
    return () => c.abort();
  }, [api, jobs, machines, hash]);
  const filtered = data?.filter((item) =>
    [item.instance, item.variant, item.run_handle].join(' ').toLowerCase().includes(query.toLowerCase()),
  );
  return (
    <Dialog title={similar ? 'Instancias de igual tamaño' : 'Todas las corridas'} close={close}>
      {similar && (
        <p>
          Otras instancias de {jobs} × {machines}. El tamaño coincidente no permite comparar directamente el
          Cmax.
        </p>
      )}
      <label className="search">
        <FileSearch size={16} />
        <input
          value={query}
          placeholder="Instancia, variante o identificador"
          onChange={(e) => setQuery(e.target.value)}
        />
      </label>
      {error ? (
        <p className="alert alert-error">{error}</p>
      ) : !filtered ? (
        <p>Consultando la base de soluciones…</p>
      ) : (
        <>
          <div className="small">
            {count > 50
              ? 'Se muestran las 50 corridas factibles más recientes.'
              : 'Resultados factibles del servidor MCP'}
          </div>
          {filtered.length ? <RunRows runs={filtered} onPick={onPick} /> : <p>Sin corridas coincidentes.</p>}
        </>
      )}
    </Dialog>
  );
}
