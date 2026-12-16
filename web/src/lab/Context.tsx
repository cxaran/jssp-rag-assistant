import { useEffect, useState, type ReactNode } from 'react';
import { BookOpen, ChevronRight, Focus, Layers, PanelRight, SlidersHorizontal, X } from 'lucide-react';
import { PreferencesPanel } from '../components/PreferencesPanel';
import { Dialog, RunRows } from './Dialogs';
import { RichText } from './RichText';
import { displayName, errorText, percent, type LabApi } from './client';
import type { ChatMetadata, Experiment, LabResult } from './types';
import type { Runs, UpdateExperiment } from './useRuns';

export type Detail =
  | 'preferences'
  | 'trace'
  | 'identity'
  | 'mix'
  | 'schedule'
  | 'reference'
  | 'gap'
  | 'history'
  | 'compare'
  | 'evidence';
type Props = {
  experiment: Experiment;
  update: UpdateExperiment;
  lab: Runs;
  api: LabApi;
  detail?: Detail;
  show: (v?: Detail) => void;
  metadata?: ChatMetadata;
  connected: boolean;
  closePanel: () => void;
  review: () => void;
  go: (id: string) => void;
  connect: () => void;
};
function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="line">
      <span>{label}</span>
      <b>{children}</b>
    </div>
  );
}
function Sources({ result: r, show }: { result: LabResult; show: Props['show'] }) {
  const entries: [Detail, string, string][] = [
    ['schedule', 'Horario validado', 'result.json · ' + r.run_handle.slice(0, 8)],
  ];
  if (r.reference) {
    entries.push([
      'reference',
      r.reference.kind === 'optimum' ? 'Óptimo conocido' : 'Cota superior publicada',
      'classical.json · ' + r.reference.value + ' unidades',
    ]);
    entries.push(['gap', 'Cálculo de la brecha', 'indicadores.md · Brecha']);
  }
  return (
    <>
      {entries.map(([id, title, sub], i) => (
        <button className="source" key={id} onClick={() => show(id)}>
          <span className="cite">{i + 1}</span>
          <span>
            <b>{title}</b>
            <small>{sub}</small>
          </span>
          <ChevronRight size={14} />
        </button>
      ))}
    </>
  );
}
function Retrieved({ metadata, open }: { metadata: ChatMetadata; open: (handle: string) => void }) {
  const context = metadata.ragContext;
  return (
    <>
      <Row label="Modelo">{metadata.model}</Row>
      <Row label="Tokens de entrada">{metadata.inputTokens ?? '—'}</Row>
      <Row label="De ellos, leídos de caché">{metadata.cachedTokens ?? '—'}</Row>
      <Row label="Tokens de salida">{metadata.outputTokens ?? '—'}</Row>
      {context?.warnings?.map((m, i) => (
        <p role="alert" className="alert alert-warn" key={i}>
          {m}
        </p>
      ))}
      <p>
        {context?.snippets.length
          ? 'Evidencia recuperada para este turno'
          : context?.enabled
            ? 'Sin fragmentos recuperados en este turno.'
            : 'RAG no disponible en este turno.'}
      </p>
      {context?.snippets.map((item, i) => {
        const handle = item.reference?.match(/^corrida ([a-f0-9]{32})$/i)?.[1];
        return (
          <details className="fragment" key={i} open={i === 0}>
            <summary>{item.title}</summary>
            <p className="small">
              {item.reference}
              {item.source === 'knowledge' ? ' · BM25 ' + item.score.toFixed(2) : ''}
            </p>
            <div className="source-text">
              {item.source === 'knowledge' ? <RichText text={item.content} /> : item.content}
            </div>
            {handle && (
              <button className="b" onClick={() => open(handle)}>
                Abrir esta corrida
              </button>
            )}
          </details>
        );
      })}
    </>
  );
}
export function Context({
  experiment,
  update,
  lab,
  api,
  detail,
  show,
  metadata,
  connected,
  closePanel,
  review,
  go,
  connect,
}: Props) {
  const { instance, preferences } = experiment;
  const { result: r, identity, records } = lab;
  const config = r?.config;
  const [text, setText] = useState('');
  const [source, setSource] = useState('');
  useEffect(() => {
    if (detail !== 'gap' && detail !== 'mix') return;
    const controller = new AbortController();
    const section = detail === 'mix' ? 'Mezcla de la población inicial' : 'Brecha contra la referencia';
    setText('Recuperando…');
    setSource('');
    api
      .knowledge(section, controller.signal)
      .then(({ fragments }) => {
        if (controller.signal.aborted) return;
        const match = fragments.find((f) => f.section === section);
        setText(match?.text || 'No se encontró la sección solicitada.');
        setSource(match ? match.source + ' § ' + match.section : '');
      })
      .catch((e) => {
        if (!controller.signal.aborted) setText(errorText(e));
      });
    return () => controller.abort();
  }, [api, detail]);
  const share = config
    ? config.mix === 'A' || !config.variant.endsWith('-KM')
      ? 0
      : config.heuristic_percent != null && config.heuristic_percent >= 0
        ? config.heuristic_percent
        : config.mix === 'B'
          ? 70
          : 80
    : 0;
  const choices = records.filter((rec) => rec.run_handle !== r?.run_handle);
  const other = choices.find((rec) => (rec.mix === 'A') !== (config?.mix === 'A'));
  let body: ReactNode = null,
    title = '';
  switch (detail) {
    case 'preferences':
      title = 'Preferencias del experimento';
      body = (
        <>
          <p>
            Gemini recibe estas preferencias al interpretar las consultas. El objetivo del motor sigue siendo
            minimizar el Cmax.
          </p>
          <PreferencesPanel
            preferences={preferences}
            numJobs={instance.numJobs}
            onAddPreference={(p) => update({ preferences: [...preferences, p] })}
            onRemovePreference={(id) => update({ preferences: preferences.filter((p) => p.id !== id) })}
          />
        </>
      );
      break;
    case 'identity':
      title = 'Identidad de la instancia';
      body = (
        <>
          <Row label="Archivo">{instance.name}</Row>
          <Row label="Origen">{instance.catalogPath ? 'Catálogo' : 'Texto del usuario'}</Row>
          <Row label="Dimensiones">
            {instance.numJobs} × {instance.numMachines}
          </Row>
          <Row label="Operaciones">{instance.metrics.totalOperations}</Row>
          <Row label="Cota inferior trivial">{instance.metrics.trivialLowerBound}</Row>
          <p>Huella lógica verificada por MCP</p>
          <div className="details">{identity?.logical_sha256 || 'Pendiente de verificación'}</div>
          <p>
            Los antecedentes se seleccionan por operaciones y duraciones. Archivos con el mismo nombre pueden
            contener problemas distintos.
          </p>
          <details className="fragment">
            <summary>Datos normalizados</summary>
            <pre className="details">{instance.rawCanonical}</pre>
          </details>
        </>
      );
      break;
    case 'trace':
    case 'schedule':
      title = detail === 'trace' ? 'Pasos de la corrida' : 'Horario validado';
      body = r && (
        <>
          <Row label="Estado final">{r.status}</Row>
          <Row label="Cmax">{r.final.makespan}</Row>
          <Row label="Operaciones">{r.schedule.total_operations}</Row>
          <Row label="Generaciones">{r.last_generation}</Row>
          <Row label="Tiempo del algoritmo">{r.final.seconds} s</Row>
          <p>
            El horario pasó la validación del motor. Su última operación termina en{' '}
            {Math.max(...r.last_operations.map((op) => op.end))}.
          </p>
          <div className="details">
            <b>run_handle</b>
            <br />
            {r.run_handle}
            <br />
            <br />
            <b>lab_run_id</b>
            <br />
            {r.lab_run_id}
            <br />
            <br />
            ags-jssp-lab {r.lab_version} · result.json · final.makespan
          </div>
          <details className="fragment">
            <summary>Parámetros registrados</summary>
            <pre className="details">{JSON.stringify(r.config, null, 2)}</pre>
          </details>
        </>
      );
      break;
    case 'reference':
      title = 'Referencia del catálogo';
      body = r?.reference && (
        <>
          <Row label="Instancia">{r.instance}</Row>
          <Row label={r.reference.kind === 'optimum' ? 'Óptimo conocido' : 'Cota superior publicada'}>
            {r.reference.value}
          </Row>
          <p>Fuente del resultado de MCP</p>
          <div className="details">data/instances/classical/classical.json</div>
          <p>
            La cota inferior LB1 de esta corrida es {r.bound_LB1?.value ?? 'desconocida'}. Se distingue del
            valor de referencia publicado.
          </p>
        </>
      );
      break;
    case 'gap':
    case 'mix':
      title = detail === 'gap' ? 'Brecha contra la referencia' : 'Inicialización de la población';
      body = (
        <>
          {detail === 'gap' && r?.reference && r.gap_reference_percent != null && (
            <p className="details">
              100 × ({r.final.makespan} − {r.reference.value}) / {r.reference.value} ={' '}
              {percent(r.gap_reference_percent)}
            </p>
          )}
          <p className="small">{source}</p>
          <div className="source-text">{source ? <RichText text={text} /> : text}</div>
        </>
      );
      break;
    case 'evidence':
      title = 'Contexto del modelo';
      body = metadata ? (
        <Retrieved metadata={metadata} open={go} />
      ) : (
        <p>Envía una consulta a Gemini para inspeccionar sus fuentes.</p>
      );
      break;
    case 'compare':
    case 'history': {
      const comparing = detail === 'compare';
      const list = comparing ? choices : records;
      title = comparing ? 'Elegir otra corrida' : 'Historial de la instancia';
      body = (
        <>
          <p>{displayName(instance)} · Hasta 50 corridas factibles con la misma huella lógica.</p>
          {list.length ? (
            <RunRows
              current={r?.run_handle}
              runs={list}
              onPick={(item) => {
                show();
                if (comparing) void lab.compare(item.run_handle);
                else go(item.run_handle);
              }}
            />
          ) : (
            <>
              <p>
                {comparing
                  ? 'Se necesitan dos horarios validados de esta instancia.'
                  : 'Esta instancia todavía no tiene corridas validadas.'}
              </p>
              <button className="primary" onClick={review}>
                Configurar corrida
              </button>
            </>
          )}
        </>
      );
      break;
    }
  }
  return (
    <>
      <aside id="evidence" aria-label="Contexto del chat">
        <header className="head">
          <PanelRight size={18} />
          <h2>Contexto del chat</h2>
          <span className="grow" />
          <button className="icon" aria-label="Cerrar contexto" onClick={closePanel}>
            <X size={17} />
          </button>
        </header>
        <div className="area">
          <div className="heading">
            <SlidersHorizontal size={16} />
            Configuración de la corrida
          </div>
          {config ? (
            <>
              {other && (
                <div className="switch">
                  {[r!, other].map((run) => {
                    const c = 'config' in run ? run.config : run;
                    return (
                      <button
                        key={run.run_handle}
                        className={run === r ? 'on' : ''}
                        onClick={() => go(run.run_handle)}
                      >
                        {c.mix === 'A' ? 'Aleatoria' : 'K-Means'} · {c.mix}
                      </button>
                    );
                  })}
                </div>
              )}
              <Row label="Variante">
                {config.variant} · {config.mix}
              </Row>
              <Row label="Población">{config.n} individuos</Row>
              <Row label="Generaciones">{config.g}</Row>
              <Row label="Semilla">{config.seed}</Row>
              <div className="divider" />
              <div className="heading">
                <Layers size={16} />
                Población inicial
              </div>
              <div className="split">
                <span style={{ width: share + '%' }} />
                <span style={{ width: 100 - share + '%' }} />
              </div>
              <div className="line small">
                <span>{share} % informada</span>
                <span>{100 - share} % aleatoria</span>
              </div>
              <button className="ink small" onClick={() => show('mix')}>
                ¿Cómo se genera la población?
              </button>
            </>
          ) : (
            <>
              <p className="small">
                {connected
                  ? 'Selecciona los parámetros para generar un horario.'
                  : 'Conecta MCP para ejecutar y recuperar corridas.'}
              </p>
              <button className="b" onClick={connected ? review : connect}>
                {connected ? 'Configurar corrida' : 'Conectar MCP local'}
              </button>
            </>
          )}
          <div className="divider" />
          <div className="heading">
            <BookOpen size={16} />
            Evidencia de la respuesta
          </div>
          {r && <Sources result={r} show={show} />}
          {metadata ? (
            <button className="b" onClick={() => show('evidence')}>
              Contexto del modelo · {metadata.ragContext?.snippets.length ?? 0} fuentes
            </button>
          ) : (
            !r && <p className="small">Aquí verás los documentos y las corridas que recupere el asistente.</p>
          )}
          <div className="divider" />
          <Row label="Instancia">{displayName(instance)}</Row>
          <Row label="Huella lógica">
            <span className="code">
              {identity ? identity.logical_sha256.slice(0, 12) + '…' : 'Pendiente'}
            </span>
          </Row>
          <button className="b" onClick={() => show('identity')}>
            <Focus size={15} />
            Verificar instancia
          </button>
          <button className="b" onClick={() => show('preferences')}>
            Preferencias · {preferences.length}
          </button>
          {connected && (
            <button className="b" onClick={() => show('history')}>
              Corridas de esta instancia · {records.length}
            </button>
          )}
        </div>
      </aside>
      {detail && (
        <Dialog title={title} close={() => show()}>
          {body}
        </Dialog>
      )}
    </>
  );
}
