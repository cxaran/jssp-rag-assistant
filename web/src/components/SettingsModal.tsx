import React, { useState } from 'react';
import { X, KeyRound, Plug, Unplug, CheckCircle2, AlertCircle } from 'lucide-react';
import type { McpConnectionConfig, McpStatusResponse, McpTransportType } from '@jssp/shared';
import { connectMcp, disconnectMcp, type GatewayHealth } from '../services/api';

interface SettingsModalProps {
  open: boolean;
  gatewayUrl: string;
  health: GatewayHealth | null;
  apiKey: string;
  model: string;
  onChangeApiKey: (key: string) => void;
  onChangeModel: (model: string) => void;
  onMcpUpdated: (status: McpStatusResponse) => void;
  onClose: () => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  gatewayUrl,
  health,
  apiKey,
  model,
  onChangeApiKey,
  onChangeModel,
  onMcpUpdated,
  onClose,
}) => {
  const [localKey, setLocalKey] = useState(apiKey);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  const [transport, setTransport] = useState<McpTransportType>(
    health?.mcp.transport && health.mcp.transport !== 'none'
      ? health.mcp.transport
      : 'http',
  );
  const [serverUrl, setServerUrl] = useState(
    health?.mcp.target && health.mcp.transport !== 'stdio'
      ? health.mcp.target
      : 'http://127.0.0.1:4000/mcp',
  );
  const [command, setCommand] = useState('');
  const [argsText, setArgsText] = useState('');
  const [mcpBusy, setMcpBusy] = useState(false);
  const [mcpError, setMcpError] = useState<string | null>(null);

  if (!open) return null;

  const handleSaveKey = async () => {
    const trimmed = localKey.trim();
    onChangeApiKey(trimmed);
    if (window.electronAPI?.isElectron && trimmed) {
      try {
        await window.electronAPI.saveApiKey(trimmed);
        setSavedNotice('Clave guardada con el cifrado del sistema.');
      } catch {
        setSavedNotice('La clave se aplicó en esta ventana, pero no se pudo guardar cifrada.');
      }
    } else {
      setSavedNotice(
        trimmed
          ? 'API key aplicada en memoria para esta ventana.'
          : 'Se usará la GEMINI_API_KEY del Gateway (.env) si existe.',
      );
    }
    setTimeout(() => setSavedNotice(null), 3500);
  };

  const handleConnectMcp = async () => {
    setMcpBusy(true);
    setMcpError(null);
    try {
      const cfg: McpConnectionConfig =
        transport === 'stdio'
          ? {
              transport: 'stdio',
              command: command.trim(),
              args: argsText.trim() ? argsText.trim().split(/\s+/) : [],
            }
          : {
              transport,
              serverUrl: serverUrl.trim(),
            };
      const status = await connectMcp(gatewayUrl, cfg);
      onMcpUpdated(status);
    } catch (err) {
      setMcpError(err instanceof Error ? err.message : String(err));
    } finally {
      setMcpBusy(false);
    }
  };

  const handleDisconnectMcp = async () => {
    setMcpBusy(true);
    setMcpError(null);
    try {
      const status = await disconnectMcp(gatewayUrl);
      onMcpUpdated(status);
    } catch (err) {
      setMcpError(err instanceof Error ? err.message : String(err));
    } finally {
      setMcpBusy(false);
    }
  };

  const models = health?.availableModels ?? [
    { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash (Recomendado)' },
    { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro' },
    { id: 'gemini-2.0-flash', label: 'Gemini 2.0 Flash' },
  ];

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" role="dialog" aria-label="Configuración" aria-modal="true" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>Configuración de Gemini y MCP</h2>
          <button type="button" className="btn-icon" aria-label="Cerrar configuración" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        <div className="modal-section">
          <h3>
            <KeyRound size={15} /> Proveedor IA (Google Gemini)
          </h3>
          <p className="help-text">
            {health?.hasDefaultApiKey
              ? 'El Gateway ya detectó una GEMINI_API_KEY configurada. Puedes sobrescribirla aquí si lo deseas.'
              : 'Ingresa tu GEMINI_API_KEY para habilitar el chat con Gemini.'}
          </p>

          <label className="field-label">Gemini API Key</label>
          <div className="inline-row">
            <input
              type="password"
              className="input"
              value={localKey}
              onChange={(e) => setLocalKey(e.target.value)}
              placeholder="AIza..."
            />
            <button
              type="button"
              className="btn btn-primary"
              onClick={handleSaveKey}
            >
              Aplicar
            </button>
          </div>

          <label className="field-label" style={{ marginTop: 12 }}>
            Modelo Gemini
          </label>
          <select
            className="select"
            value={model}
            onChange={(e) => onChangeModel(e.target.value)}
          >
            {models.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </select>

          {savedNotice && (
            <div className="notice-ok">
              <CheckCircle2 size={14} /> {savedNotice}
            </div>
          )}
        </div>

        <div className="modal-section">
          <h3>
            <Plug size={15} /> Servidor MCP de KM-GA
          </h3>
          <p className="help-text">
            Conecta aquí el servidor MCP de KM-GA (carpeta mcp_server) por HTTP (Streamable), SSE o stdio. Sus herramientas aparecerán automáticamente en el chat.
          </p>

          <div className="mcp-status-box">
            <span>
              Estado:{' '}
              <strong>
                {health?.mcp.connected ? 'Conectado' : 'Desconectado'}
              </strong>
            </span>
            {health?.mcp.connected && (
              <span className="badge badge-ok">
                {health.mcp.tools.length} herramientas
              </span>
            )}
          </div>

          {health?.mcp.connected && health.mcp.tools.length > 0 && (
            <details className="fragment"><summary>Ver herramientas disponibles</summary><ul className="tool-list">
              {health.mcp.tools.map((t) => (
                <li key={t.name}>
                  <code>{t.name}</code>
                  {t.description ? ` — ${t.description}` : ''}
                </li>
              ))}
            </ul></details>
          )}

          <label className="field-label">Transporte MCP</label>
          <select
            className="select"
            value={transport}
            onChange={(e) => setTransport(e.target.value as McpTransportType)}
          >
            <option value="http">Streamable HTTP (URL)</option>
            <option value="sse">SSE (URL)</option>
            <option value="stdio">Proceso local (stdio)</option>
          </select>

          {transport === 'stdio' ? (
            <>
              <label className="field-label" style={{ marginTop: 10 }}>
                Comando
              </label>
              <input
                type="text"
                className="input"
                value={command}
                onChange={(e) => setCommand(e.target.value)}
                placeholder="node / python"
              />
              <label className="field-label" style={{ marginTop: 10 }}>
                Argumentos (separados por espacio)
              </label>
              <input
                type="text"
                className="input"
                value={argsText}
                onChange={(e) => setArgsText(e.target.value)}
                placeholder="-3.11 ruta/al/servidor/run_server.py"
              />
            </>
          ) : (
            <>
              <label className="field-label" style={{ marginTop: 10 }}>
                URL del servidor MCP
              </label>
              <input
                type="text"
                className="input"
                value={serverUrl}
                onChange={(e) => setServerUrl(e.target.value)}
                placeholder="http://127.0.0.1:4000/mcp"
              />
            </>
          )}

          {mcpError && (
            <div className="alert alert-error" style={{ marginTop: 10 }}>
              <AlertCircle size={14} /> {mcpError}
            </div>
          )}

          <div className="inline-row" style={{ marginTop: 12 }}>
            <button
              type="button"
              className="btn btn-primary"
              disabled={mcpBusy}
              onClick={handleConnectMcp}
            >
              <Plug size={14} />
              {mcpBusy ? 'Conectando...' : 'Conectar MCP'}
            </button>
            {health?.mcp.connected && (
              <button
                type="button"
                className="btn btn-secondary"
                disabled={mcpBusy}
                onClick={handleDisconnectMcp}
              >
                <Unplug size={14} />
                Desconectar
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
