import React, { useMemo, useRef, useState } from 'react';
import {
  FileText,
  Upload,
  Trash2,
  ClipboardPaste,
  Search,
  ChevronDown,
  ChevronUp,
  Layers,
} from 'lucide-react';
import { parseJsspInstance, type JsspInstance } from '@jssp/shared';
import type { SampleInstanceItem } from '../services/api';

interface InstancePanelProps {
  initialFilter?: string;
  instance: JsspInstance | null;
  samples: SampleInstanceItem[];
  onLoadInstance: (instance: JsspInstance) => void;
  onClearInstance: () => void;
}

export const InstancePanel: React.FC<InstancePanelProps> = ({
  initialFilter,
  instance,
  samples,
  onLoadInstance,
  onClearInstance,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [pasteMode, setPasteMode] = useState(false);
  const [pasteName, setPasteName] = useState('instancia_manual.txt');
  const [pasteText, setPasteText] = useState('');
  const [parseErrors, setParseErrors] = useState<string[]>([]);
  const [parseWarnings, setParseWarnings] = useState<string[]>([]);
  const [jobFilter, setJobFilter] = useState('');
  const [sampleFilter, setSampleFilter] = useState(initialFilter ?? '');
  const [showRaw, setShowRaw] = useState(false);

  const handleParseRaw = (rawText: string, name: string) => {
    const result = parseJsspInstance(rawText, name);
    setParseErrors(result.errors);
    setParseWarnings(result.warnings);
    if (result.ok && result.instance) {
      onLoadInstance(result.instance);
      setPasteMode(false);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    handleParseRaw(text, file.name);
    e.target.value = '';
  };

  const filteredJobs = useMemo(() => {
    if (!instance) return [];
    const q = jobFilter.trim().toLowerCase();
    if (!q) return instance.jobs;
    return instance.jobs.filter(
      (job) =>
        job.label.toLowerCase().includes(q) ||
        String(job.id) === q ||
        job.operations.some((op) => `m${op.machine}`.includes(q)),
    );
  }, [instance, jobFilter]);

  const filteredSamples = useMemo(() => {
    const q = sampleFilter.trim().toLowerCase();
    if (!q) return samples;
    return samples.filter((sample) => sample.filename.toLowerCase().includes(q));
  }, [sampleFilter, samples]);

  return (
    <section className="card instance-card">
      <div className="card-header">
        <div className="card-title">
          <Layers size={16} />
          <span>Instancia JSSP</span>
        </div>
        {instance && (
          <button
            type="button"
            className="btn-icon danger"
            onClick={() => {
              onClearInstance();
              setParseErrors([]);
              setParseWarnings([]);
            }}
            title="Quitar instancia del contexto"
          >
            <Trash2 size={14} />
          </button>
        )}
      </div>

      <div className="instance-actions">
        <input
          ref={fileInputRef}
          type="file"
          accept=".txt,.jssp,.dat"
          onChange={handleFileChange}
          hidden
        />
        <button
          type="button"
          className="btn btn-secondary"
          onClick={() => fileInputRef.current?.click()}
        >
          <Upload size={14} />
          Cargar archivo
        </button>
        <button
          type="button"
          className="btn btn-secondary"
          onClick={() => setPasteMode((prev) => !prev)}
        >
          <ClipboardPaste size={14} />
          {pasteMode ? 'Cerrar editor' : 'Pegar texto'}
        </button>
      </div>

      {samples.length > 0 && (
        <div className="samples-strip">
          <span className="muted-label">
            Instancias disponibles ({samples.length}):
          </span>
          <div className="job-filter-row">
            <Search size={13} />
            <input
              type="text"
              className="filter-input"
              value={sampleFilter}
              onChange={(e) => setSampleFilter(e.target.value)}
              placeholder="Buscar por nombre o familia (ej. ft06, la, dmu)"
              aria-label="Buscar instancia"
            />
          </div>
          <div className="sample-chips">
            {filteredSamples.map((s) => (
              <button
                key={s.filename}
                type="button"
                className={`chip ${instance?.name === s.filename ? 'chip-active' : ''}`}
                onClick={() => {
                  setParseErrors([]);
                  setParseWarnings([]);
                  onLoadInstance(s.instance);
                }}
              >
                {s.filename} ({s.numJobs}×{s.numMachines})
              </button>
            ))}
            {filteredSamples.length === 0 && (
              <span className="muted-label">No hay instancias coincidentes.</span>
            )}
          </div>
        </div>
      )}

      {pasteMode && (
        <div className="paste-box">
          <input
            type="text"
            className="input"
            value={pasteName}
            onChange={(e) => setPasteName(e.target.value)}
            placeholder="Nombre de instancia (ej. ta01.txt)"
          />
          <textarea
            className="textarea mono"
            rows={6}
            value={pasteText}
            onChange={(e) => setPasteText(e.target.value)}
            placeholder={`Formato estándar:\nn m\nmáq tiempo máq tiempo ...\n\nEjemplo:\n2 2\n0 4 1 6\n1 3 0 5`}
          />
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => handleParseRaw(pasteText, pasteName || 'manual.txt')}
          >
            Validar y cargar en contexto
          </button>
        </div>
      )}

      {parseErrors.length > 0 && (
        <div className="alert alert-error">
          <strong>Error de formato JSSP:</strong>
          <ul>
            {parseErrors.map((err, i) => (
              <li key={i}>{err}</li>
            ))}
          </ul>
        </div>
      )}

      {parseWarnings.length > 0 && (
        <div className="alert alert-warn">
          <strong>Advertencias:</strong>
          <ul>
            {parseWarnings.map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
        </div>
      )}

      {instance ? (
        <div className="instance-details">
          <div className="instance-name-row">
            <FileText size={14} />
            <strong>{instance.name}</strong>
            <span className="badge badge-info">En contexto LLM</span>
          </div>

          <div className="kpi-grid">
            <div className="kpi">
              <span className="kpi-label">Trabajos (n)</span>
              <span className="kpi-value">{instance.numJobs}</span>
            </div>
            <div className="kpi">
              <span className="kpi-label">Máquinas (m)</span>
              <span className="kpi-value">{instance.numMachines}</span>
            </div>
            <div className="kpi">
              <span className="kpi-label">Operaciones</span>
              <span className="kpi-value">{instance.metrics.totalOperations}</span>
            </div>
            <div className="kpi">
              <span className="kpi-label">Cota inf. Cmax</span>
              <span className="kpi-value">{instance.metrics.trivialLowerBound}</span>
            </div>
          </div>

          <div className="job-filter-row">
            <Search size={13} />
            <input
              type="text"
              className="filter-input"
              value={jobFilter}
              onChange={(e) => setJobFilter(e.target.value)}
              placeholder="Filtrar trabajo (ej. 2) o máquina (ej. m0)..."
            />
          </div>

          <div className="jobs-table-wrap">
            {filteredJobs.map((job) => (
              <div key={job.id} className="job-row">
                <div className="job-meta">
                  <span className="job-id">T{job.id}</span>
                  <span className="job-total">Σ {job.totalDuration}</span>
                </div>
                <div className="ops-strip">
                  {job.operations.map((op) => (
                    <span key={op.step} className="op-pill">
                      M{op.machine}
                      <small>({op.duration})</small>
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>

          <button
            type="button"
            className="btn-link"
            onClick={() => setShowRaw((prev) => !prev)}
          >
            {showRaw ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            {showRaw ? 'Ocultar formato crudo' : 'Ver formato crudo (n m)'}
          </button>

          {showRaw && (
            <pre className="raw-preview mono">{instance.rawCanonical}</pre>
          )}
        </div>
      ) : (
        <div className="empty-mini">
          Carga una instancia clásica JSSP (`n m` + filas de pares máquina–tiempo) o elige un ejemplo para incluirla automáticamente en el contexto del chat.
        </div>
      )}
    </section>
  );
};
