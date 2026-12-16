import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AppWindow,
  BookOpen,
  ChartGantt,
  Database,
  FolderPlus,
  Layers,
  MessageSquare,
  PanelLeftClose,
  Plug,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Trash2,
} from 'lucide-react';
import type { JsspInstance } from '@jssp/shared';
import { SettingsModal } from './components/SettingsModal';
import { InstancePanel } from './components/InstancePanel';
import { fetchHealth, fetchSamples, type GatewayHealth, type SampleInstanceItem } from './services/api';
import { displayName, errorText, laboratory, post, shortName } from './lab/client';
import { AllRuns, Dialog, KnowledgeSearch } from './lab/Dialogs';
import { Workspace } from './lab/Workspace';
import {
  loadExperiments,
  matchingExperiment,
  read,
  removeThread,
  save,
  saveExperiments,
} from './lab/storage';
import type { Experiment, InstanceInfo, RunRecord } from './lab/types';
import './lab/lab.css';

type Overlay = 'settings' | 'instance' | 'all' | 'new' | 'remove' | 'knowledge' | 'similar';
export type OpenPanel = (panel: Overlay, query?: string) => void;

export function App() {
  const [base, setBase] = useState<string>();
  const [health, setHealth] = useState<GatewayHealth>();
  const [samples, setSamples] = useState<SampleInstanceItem[]>([]);
  const [error, setError] = useState('');
  const [connecting, setConnecting] = useState(false);
  const [apiKey, setKey] = useState('');
  const [model, setModel] = useState('');
  const [search, setSearch] = useState('');
  const [overlay, setOverlay] = useState<Overlay>();
  const [query, setQuery] = useState<string>();
  const [experiments, setExperiments] = useState(loadExperiments);
  const [selected, setSelected] = useState(() => read('active', ''));
  const [storageIssue, setStorageIssue] = useState(false);
  const [mobile, setMobile] = useState<'nav' | 'info'>();
  const [inspector, setInspector] = useState(true);
  const [revision, setRevision] = useState(0);
  const request = useRef(0);
  const api = useMemo(() => laboratory(base || ''), [base]);
  const active = experiments.find((e) => e.id === selected) ?? experiments[0];
  const [similar, setSimilar] = useState<InstanceInfo>();
  const openPanel: OpenPanel = (panel, initial) => {
    setQuery(initial);
    setOverlay(panel);
    setMobile(undefined);
  };
  const close = () => setOverlay(undefined);
  const refresh = useCallback(async (url: string) => {
    const current = ++request.current;
    try {
      const [h, items] = await Promise.all([fetchHealth(url), fetchSamples(url)]);
      if (current !== request.current) return;
      setHealth(h);
      setModel((prev) => prev || h.defaultModel);
      setSamples(items);
      setError('');
      setRevision((v) => v + 1);
    } catch (e) {
      if (current === request.current) {
        setHealth(undefined);
        setError(errorText(e));
      }
    }
  }, []);
  useEffect(() => {
    let alive = true;
    async function init() {
      const cfg = await window.electronAPI?.getConfig();
      if (!alive) return;
      setBase(cfg?.gatewayUrl || '');
      if (cfg?.defaultModel) setModel(cfg.defaultModel);
      await refresh(cfg?.gatewayUrl || '');
    }
    init().catch((e) => setError(errorText(e)));
    return () => {
      alive = false;
      request.current++;
    };
  }, [refresh]);

  useEffect(() => {
    if (!saveExperiments(experiments) || !save('active', active?.id ?? '')) setStorageIssue(true);
  }, [experiments, active?.id]);
  const activate = (id: string) => {
    setSelected(id);
    setSearch('');
    setMobile(undefined);
    close();
  };
  const choose = (instance: JsspInstance, force = false, run?: string) => {
    const previous = !force && matchingExperiment(experiments, instance);
    if (previous) {
      if (run)
        setExperiments((curr) => curr.map((e) => (e.id === previous.id ? { ...e, activeRun: run } : e)));
      activate(previous.id);
      return;
    }
    const id = crypto.randomUUID();
    setExperiments((curr) => [{ id, instance, preferences: [], activeRun: run }, ...curr]);
    activate(id);
  };
  // El primer inicio ofrece FT06 (del catálogo real) y permite cargar cualquier archivo.
  const initialized = useRef(false);
  useEffect(() => {
    if (!initialized.current && samples.length) {
      initialized.current = true;
      if (!experiments.length)
        choose((samples.find((i) => i.filename === 'ft/ft06.txt') ?? samples[0]).instance);
    }
  }, [samples]);
  const activeId = active?.id;
  const update = useCallback(
    (patch: Partial<Experiment>) => {
      setExperiments((curr) => curr.map((e) => (e.id === activeId ? { ...e, ...patch } : e)));
    },
    [activeId],
  );
  function pickRun(run: RunRecord) {
    const existing = experiments.find((e) => e.hash === run.logical_sha256);
    const entry = samples.find(
      (item) => shortName(item.filename).toLowerCase().replace(/^yn0/, 'yn') === run.instance.toLowerCase(),
    );
    if (existing) {
      setExperiments((curr) =>
        curr.map((e) => (e.id === existing.id ? { ...e, activeRun: run.run_handle } : e)),
      );
      activate(existing.id);
    } else if (entry && run.origin === 'catalog') choose(entry.instance, false, run.run_handle);
    else {
      close();
      setError(
        'Para vincular esta corrida carga el archivo de la instancia ' +
          run.instance +
          ' y verifica su huella.',
      );
    }
  }
  async function connect() {
    if (connecting || base === undefined) return;
    setConnecting(true);
    setError('');
    try {
      const state = await post<GatewayHealth['mcp']>(base + '/api/mcp/local', {});
      await refresh(base);
      if (!state.connected) throw new Error(state.lastError || 'No se pudo iniciar el servidor MCP local.');
    } catch (e) {
      setError(errorText(e));
    } finally {
      setConnecting(false);
    }
  }
  const connected = Boolean(health?.mcp.connected);
  const filtered = experiments.filter((e) => e.instance.name.toLowerCase().includes(search.toLowerCase()));
  const found = search.trim()
    ? samples.filter((item) => item.filename.toLowerCase().includes(search.trim().toLowerCase())).slice(0, 15)
    : [];
  const openInfo = (show = true) => {
    if (window.matchMedia('(max-width:1110px)').matches) setMobile(show ? 'info' : undefined);
    else setInspector(show);
  };
  const warn = error || (storageIssue ? 'No se pudo guardar el historial en este navegador.' : '');
  return (
    <div
      id="shell"
      className={[
        mobile === 'nav' ? 'naving' : mobile === 'info' ? 'drawer' : '',
        inspector ? '' : 'hide',
      ].join(' ')}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          setMobile(undefined);
          if (overlay === 'settings') close();
        }
      }}
    >
      <div id="veil" onClick={() => setMobile(undefined)} />
      <aside id="navpanel" aria-label="Experimentos">
        <div className="logo">
          <span className="brand">
            <ChartGantt size={23} />
          </span>
          <b>JSSP Lab</b>
          <span className="grow" />
          <button
            className="icon show-nav"
            aria-label="Cerrar navegación"
            onClick={() => setMobile(undefined)}
          >
            <PanelLeftClose size={18} />
          </button>
        </div>
        <label className="search">
          <Search size={16} />
          <input
            type="search"
            placeholder="Buscar instancia"
            aria-label="Buscar instancia"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
        {search.trim() && (
          <div className="matches">
            {found.map((i) => (
              <button className="nav" key={i.filename} onClick={() => choose(i.instance)}>
                {displayName(i.instance)}
                <small>
                  {i.numJobs} × {i.numMachines}
                </small>
              </button>
            ))}
            {!found.length && !filtered.length && <small>Sin coincidencias</small>}
          </div>
        )}
        <button className="nav new" onClick={() => openPanel('new')}>
          <Plus size={17} />
          Nuevo experimento
        </button>
        <button className="nav" onClick={() => openPanel('instance')}>
          <Layers size={17} />
          Instancias <span className="count">{samples.length || ''}</span>
        </button>
        <button className="nav" onClick={() => openPanel('all')}>
          <Database size={17} />
          Todas las corridas
        </button>
        <button className="nav" onClick={() => openPanel('knowledge')}>
          <BookOpen size={17} />
          Base de conocimiento
        </button>
        <div className="caption">Experimentos</div>
        <div id="list">
          {filtered.map((e) => (
            <button
              key={e.id}
              className={'nav ' + (e.id === activeId ? 'on' : '')}
              onClick={() => activate(e.id)}
              title={e.instance.name + ' · ' + (e.hash || 'Pendiente de verificación')}
            >
              <MessageSquare size={16} />
              <span className="experiment-label">
                <b>{displayName(e.instance)}</b>
                <small>
                  {e.instance.numJobs} trabajos × {e.instance.numMachines} máquinas
                </small>
                <small>
                  {e.pendingRun
                    ? 'En ejecución'
                    : (e.instance.catalogPath ? 'Catálogo' : 'Archivo') +
                      ' · ' +
                      (e.activeRun || e.id).slice(0, 6)}
                </small>
              </span>
            </button>
          ))}
        </div>
        <div className="sidefoot">
          {active && (
            <button className="nav" disabled={!!active.pendingRun} onClick={() => openPanel('remove')}>
              <Trash2 size={15} />
              Quitar experimento
            </button>
          )}
          {window.electronAPI?.isElectron && (
            <button className="nav" onClick={() => window.electronAPI?.openNewWindow()}>
              <AppWindow size={16} />
              Nueva ventana
            </button>
          )}
          <button className="nav" onClick={() => openPanel('settings')}>
            <Settings size={16} />
            Configuración
          </button>
          <div className="flex">
            <button
              className="nav"
              title={health?.rag.message}
              onClick={connected ? () => openPanel('settings') : connect}
              disabled={connecting || !health}
            >
              <Plug size={16} className={connected ? 'good' : ''} />
              {connecting
                ? 'Conectando…'
                : connected
                  ? health?.rag.enabled
                    ? 'MCP y RAG activos'
                    : 'MCP activo'
                  : 'Conectar MCP local'}
            </button>
            <button
              className="icon"
              aria-label="Actualizar conexiones"
              title="Actualizar conexiones"
              onClick={() => refresh(base || '')}
            >
              <RefreshCw size={15} />
            </button>
          </div>
          {!health && <p>{error ? 'Gateway sin conexión' : 'Conectando al gateway…'}</p>}
        </div>
      </aside>
      {warn && (
        <div className="toast" role="alert">
          {warn}
          <button
            className="b"
            onClick={() => {
              setError('');
              setStorageIssue(false);
            }}
          >
            Cerrar
          </button>
        </div>
      )}
      {active && base !== undefined ? (
        <Workspace
          key={active.id}
          api={api}
          experiment={active}
          update={update}
          health={health}
          apiKey={apiKey}
          model={model}
          base={base}
          connected={connected}
          connecting={connecting}
          connect={connect}
          revision={revision}
          openPanel={openPanel}
          onNav={() => setMobile('nav')}
          onSimilar={(info) => {
            setSimilar(info);
            openPanel('similar');
          }}
          onInspector={openInfo}
          toggleInspector={() =>
            openInfo(window.matchMedia('(max-width:1110px)').matches ? mobile !== 'info' : !inspector)
          }
        />
      ) : (
        <main className="blank">
          <FolderPlus size={36} />
          <h1>{health ? 'Selecciona una instancia' : 'JSSP Lab'}</h1>
          <button className="primary" onClick={() => openPanel('new')}>
            Nuevo experimento
          </button>
          <button className="b" onClick={() => refresh(base || '')}>
            Actualizar catálogo
          </button>
        </main>
      )}
      {(overlay === 'instance' || overlay === 'new') && (
        <Dialog title={overlay === 'new' ? 'Nuevo experimento' : 'Catálogo y archivos'} close={close}>
          <InstancePanel
            initialFilter={query}
            instance={overlay === 'instance' ? (active?.instance ?? null) : null}
            samples={samples}
            onLoadInstance={(i) => choose(i, overlay === 'new')}
            onClearInstance={() => setOverlay('new')}
          />
        </Dialog>
      )}
      {overlay === 'remove' && active && (
        <Dialog title="Quitar experimento" close={close}>
          <p>
            Se quitarán de este navegador el hilo y las preferencias de {displayName(active.instance)}. Las
            corridas del servidor se conservarán.
          </p>
          <button
            className="btn btn-danger"
            onClick={() => {
              removeThread(active.id);
              setExperiments((list) => list.filter((e) => e.id !== active.id));
              close();
            }}
          >
            Quitar de esta lista
          </button>
        </Dialog>
      )}
      {(overlay === 'all' || overlay === 'similar' || overlay === 'knowledge') &&
        (!connected ? (
          <Dialog title="Conecta el optimizador" close={close}>
            <p>El historial y las fuentes se consultan en el servidor MCP de KM-GA.</p>
            <div className="flex">
              <button
                className="primary"
                disabled={connecting}
                onClick={() => {
                  close();
                  void connect();
                }}
              >
                Conectar MCP local
              </button>
              <button className="b" onClick={() => openPanel('settings')}>
                Configurar servidor
              </button>
            </div>
          </Dialog>
        ) : overlay === 'knowledge' ? (
          <KnowledgeSearch api={api} initial={query} close={close} />
        ) : (
          <AllRuns
            api={api}
            similar={overlay === 'similar' ? similar : undefined}
            close={close}
            onPick={pickRun}
          />
        ))}
      {overlay === 'settings' && (
        <SettingsModal
          open
          gatewayUrl={base || ''}
          health={health ?? null}
          apiKey={apiKey}
          model={model}
          onChangeApiKey={setKey}
          onChangeModel={setModel}
          onMcpUpdated={() => refresh(base || '')}
          onClose={() => {
            close();
            void refresh(base || '');
          }}
        />
      )}
    </div>
  );
}
