import React, { useCallback, useEffect, useState } from 'react';
import {
  Cpu,
  Settings,
  Plug,
  Database,
  AppWindow,
  RefreshCw,
} from 'lucide-react';
import type {
  JsspInstance,
  McpStatusResponse,
  OperatorPreference,
} from '@jssp/shared';
import { ChatPanel } from './components/ChatPanel';
import { InstancePanel } from './components/InstancePanel';
import { PreferencesPanel } from './components/PreferencesPanel';
import { SettingsModal } from './components/SettingsModal';
import {
  fetchHealth,
  fetchSamples,
  type GatewayHealth,
  type SampleInstanceItem,
} from './services/api';

export const App: React.FC = () => {
  // Todo el estado vive únicamente en memoria JS (se borra al cerrar la ventana)
  const [gatewayUrl, setGatewayUrl] = useState<string>('');
  const [windowNumber, setWindowNumber] = useState<number>(1);
  const [health, setHealth] = useState<GatewayHealth | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);
  const [samples, setSamples] = useState<SampleInstanceItem[]>([]);

  const [apiKey, setApiKey] = useState<string>('');
  const [model, setModel] = useState<string>('gemini-2.5-flash');
  const [instance, setInstance] = useState<JsspInstance | null>(null);
  const [preferences, setPreferences] = useState<OperatorPreference[]>([]);
  const [settingsOpen, setSettingsOpen] = useState<boolean>(false);

  const loadGatewayInfo = useCallback(async (baseUrl: string) => {
    try {
      setHealthError(null);
      const [h, sampleList] = await Promise.all([
        fetchHealth(baseUrl),
        fetchSamples(baseUrl),
      ]);
      setHealth(h);
      setModel((prev) => prev || h.defaultModel);
      setSamples(sampleList);
      if (!h.hasDefaultApiKey) {
        setSettingsOpen(true);
      }
    } catch (err) {
      setHealthError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      if (window.electronAPI?.isElectron) {
        const cfg = await window.electronAPI.getConfig();
        if (!active) return;
        setGatewayUrl(cfg.gatewayUrl);
        setWindowNumber(cfg.windowNumber);
        setModel(cfg.defaultModel || 'gemini-2.5-flash');
        await loadGatewayInfo(cfg.gatewayUrl);
      } else {
        // En modo Vite dev o servidor estático, usamos rutas relativas (/api/*)
        await loadGatewayInfo('');
      }
    })();
    return () => {
      active = false;
    };
  }, [loadGatewayInfo]);

  const handleMcpUpdated = (mcpStatus: McpStatusResponse) => {
    setHealth((prev) => (prev ? { ...prev, mcp: mcpStatus } : prev));
  };

  const hasApiKeyConfigured = Boolean(apiKey.trim() || health?.hasDefaultApiKey);

  return (
    <div className="app-root">
      <header className="topbar">
        <div className="brand">
          <div className="brand-icon">
            <Cpu size={18} />
          </div>
          <div>
            <h1>
              Asistente JSSP · KM-GA
              {window.electronAPI?.isElectron && (
                <span className="window-tag">Ventana #{windowNumber}</span>
              )}
            </h1>
            <span className="brand-sub">
              Gateway Express sin estado · Gemini · Hooks MCP &amp; RAG
            </span>
          </div>
        </div>

        <div className="topbar-status">
          <span
            className={`status-pill ${health?.ok ? 'pill-ok' : 'pill-err'}`}
            title={healthError ?? 'Gateway Express operativo'}
          >
            Gateway: {health?.ok ? 'Activo' : 'Sin conexión'}
          </span>

          <button
            type="button"
            className={`status-pill clickable ${health?.mcp.connected ? 'pill-ok' : 'pill-warn'}`}
            onClick={() => setSettingsOpen(true)}
            title="Configurar conexión al servidor MCP de KM-GA"
          >
            <Plug size={12} />
            MCP:{' '}
            {health?.mcp.connected
              ? `Conectado (${health.mcp.tools.length})`
              : 'Listo (desconectado)'}
          </button>

          <span
            className="status-pill pill-muted"
            title={health?.rag.message ?? 'RAG no disponible'}
          >
            <Database size={12} />
            RAG: {health?.rag.enabled ? 'activo' : 'inactivo'}
          </span>

          {window.electronAPI?.isElectron && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => window.electronAPI?.openNewWindow()}
              title="Abrir otra ventana independiente contra el mismo Gateway"
            >
              <AppWindow size={14} />
              Nueva ventana
            </button>
          )}

          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => loadGatewayInfo(gatewayUrl)}
            title="Refrescar estado del Gateway"
          >
            <RefreshCw size={14} />
          </button>

          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => setSettingsOpen(true)}
          >
            <Settings size={14} />
            Configurar
          </button>
        </div>
      </header>

      <main className="workspace-grid">
        <aside className="sidebar-col">
          <InstancePanel
            instance={instance}
            samples={samples}
            onLoadInstance={setInstance}
            onClearInstance={() => setInstance(null)}
          />
          <PreferencesPanel
            preferences={preferences}
            numJobs={instance?.numJobs ?? 0}
            onAddPreference={(pref) =>
              setPreferences((prev) => [...prev, pref])
            }
            onRemovePreference={(id) =>
              setPreferences((prev) => prev.filter((p) => p.id !== id))
            }
          />
        </aside>

        <div className="main-col">
          <ChatPanel
            gatewayUrl={gatewayUrl}
            apiKey={apiKey}
            model={model}
            instance={instance}
            preferences={preferences}
            mcpConnected={Boolean(health?.mcp.connected)}
            hasApiKeyConfigured={hasApiKeyConfigured}
            onOpenSettings={() => setSettingsOpen(true)}
          />
        </div>
      </main>

      <SettingsModal
        open={settingsOpen}
        gatewayUrl={gatewayUrl}
        health={health}
        apiKey={apiKey}
        model={model}
        onChangeApiKey={(k) => {
          setApiKey(k);
          if (window.electronAPI?.isElectron) {
            setTimeout(() => loadGatewayInfo(gatewayUrl), 200);
          }
        }}
        onChangeModel={setModel}
        onMcpUpdated={handleMcpUpdated}
        onClose={() => setSettingsOpen(false)}
      />
    </div>
  );
};
