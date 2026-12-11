import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useChat } from '@ai-sdk/react';
import {
  DefaultChatTransport,
  getToolOrDynamicToolName,
  isToolOrDynamicToolUIPart,
  type UIMessage,
} from 'ai';
import {
  Send,
  Square,
  Trash2,
  Bot,
  User,
  Wrench,
  Sparkles,
  DatabaseZap,
} from 'lucide-react';
import type { JsspInstance, OperatorPreference } from '@jssp/shared';

interface ChatPanelProps {
  gatewayUrl: string;
  apiKey: string;
  model: string;
  instance: JsspInstance | null;
  preferences: OperatorPreference[];
  mcpConnected: boolean;
  hasApiKeyConfigured: boolean;
  onOpenSettings: () => void;
}

interface UsageMetadata {
  model?: string;
  inputTokens?: number;
  outputTokens?: number;
  cachedTokens?: number;
  mcpConnected?: boolean;
  ragStatus?: string;
}

type AssistantUIMessage = UIMessage<UsageMetadata>;

export const ChatPanel: React.FC<ChatPanelProps> = ({
  gatewayUrl,
  apiKey,
  model,
  instance,
  preferences,
  mcpConnected,
  hasApiKeyConfigured,
  onOpenSettings,
}) => {
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const [input, setInput] = useState('');

  const transport = useMemo(
    () =>
      new DefaultChatTransport({
        api: `${gatewayUrl}/api/chat`,
      }),
    [gatewayUrl],
  );

  const { messages, setMessages, sendMessage, status, stop, error } =
    useChat<AssistantUIMessage>({
      transport,
    });

  const isLoading = status === 'submitted' || status === 'streaming';

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isLoading]);

  const dispatchUserText = (rawText: string) => {
    const text = rawText.trim();
    if (!text || isLoading || !hasApiKeyConfigured) return;

    const headers: Record<string, string> = {};
    if (apiKey.trim()) {
      headers['x-gemini-api-key'] = apiKey.trim();
    }

    sendMessage(
      { text },
      {
        headers,
        body: {
          instance,
          preferences,
          model,
        },
      },
    );
    setInput('');
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    dispatchUserText(input);
  };

  const quickPrompts = instance
    ? [
        `Analiza la instancia ${instance.name} e identifica qué trabajo dura más y qué máquina tiene mayor carga.`,
        'Propón una configuración inicial de parámetros KM-GA (parada, % K-Means, mutación, selección y reemplazo) para esta instancia.',
        'Si quiero que el Trabajo 2 termine primero aunque el Cmax sea igual, ¿cómo deberíamos parametrizar KM-GA cuando el MCP esté conectado?',
      ]
    : [
        'Explícame brevemente cómo trabajan juntos el LLM, el RAG y el servidor MCP de KM-GA en este asistente.',
        '¿Qué formato debe tener un archivo de instancia clásica JSSP para cargarlo aquí?',
        '¿Qué parámetros del algoritmo KM-GA puedo ajustar antes de ejecutar una instancia?',
      ];

  return (
    <section className="chat-shell">
      <div className="chat-header">
        <div className="chat-header-left">
          <Bot size={18} />
          <div>
            <h2>Chat Orquestador LLM</h2>
            <span className="chat-subtitle">
              Contexto completo en memoria JS · Sin sesiones ni BD · Prefijo optimizado para caché
            </span>
          </div>
        </div>
        {messages.length > 0 && (
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => setMessages([])}
            title="Borrar historial en memoria"
          >
            <Trash2 size={14} />
            Limpiar chat
          </button>
        )}
      </div>

      {!hasApiKeyConfigured && (
        <div className="banner-key">
          <span>
            Falta configurar tu <strong>GEMINI_API_KEY</strong> para enviar mensajes.
          </span>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={onOpenSettings}
          >
            Ingresar API Key
          </button>
        </div>
      )}

      <div className="chat-messages">
        {messages.length === 0 ? (
          <div className="chat-empty">
            <div className="empty-icon">
              <Sparkles size={26} />
            </div>
            <h3>Asistente JSSP + KM-GA</h3>
            <p>
              {instance
                ? `Instancia "${instance.name}" (${instance.numJobs}×${instance.numMachines}) lista en el contexto. Pregunta sobre su estructura o prepara parámetros KM-GA.`
                : 'Carga una instancia JSSP en el panel izquierdo o inicia una conversación con Gemini.'}
            </p>
            <div className="starter-grid">
              {quickPrompts.map((prompt, idx) => (
                <button
                  key={idx}
                  type="button"
                  className="starter-card"
                  disabled={!hasApiKeyConfigured || isLoading}
                  onClick={() => dispatchUserText(prompt)}
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((msg) => {
            const usage = msg.metadata;

            return (
              <div
                key={msg.id}
                className={`msg-row ${msg.role === 'user' ? 'msg-user' : 'msg-assistant'}`}
              >
                <div className="msg-avatar">
                  {msg.role === 'user' ? <User size={15} /> : <Bot size={15} />}
                </div>
                <div className="msg-body">
                  {msg.parts.map((part, idx) => {
                    if (part.type === 'text') {
                      if (!part.text) return null;
                      return (
                        <div key={idx} className="msg-content">
                          {part.text}
                        </div>
                      );
                    }

                    if (isToolOrDynamicToolUIPart(part)) {
                      const toolName = getToolOrDynamicToolName(part);
                      const isDone = part.state === 'output-available';
                      const isError = part.state === 'output-error';
                      const payload = isDone
                        ? part.output
                        : isError
                          ? { error: part.errorText }
                          : part.input;

                      return (
                        <div key={part.toolCallId || idx} className="tool-card">
                          <div className="tool-card-head">
                            <Wrench size={13} />
                            <span>Tool: {toolName}</span>
                            <span className="badge badge-info">
                              {isDone
                                ? 'Completada'
                                : isError
                                  ? 'Error'
                                  : 'Ejecutando'}
                            </span>
                          </div>
                          <pre className="tool-json mono">
                            {JSON.stringify(payload, null, 2)}
                          </pre>
                        </div>
                      );
                    }

                    return null;
                  })}

                  {usage && typeof usage.inputTokens === 'number' && (
                    <div className="usage-line">
                      <DatabaseZap size={12} />
                      <span>
                        {usage.model} · entrada: {usage.inputTokens} · caché:{' '}
                        <strong>{usage.cachedTokens ?? 0}</strong> · salida:{' '}
                        {usage.outputTokens ?? 0}
                      </span>
                    </div>
                  )}
                </div>
              </div>
            );
          })
        )}

        {error && (
          <div className="alert alert-error">
            <strong>Error en la petición:</strong> {error.message}
          </div>
        )}

        <div ref={bottomRef} />
      </div>

      <form className="chat-composer" onSubmit={handleSubmit}>
        <div className="composer-context-bar">
          <span>
            Instancia:{' '}
            <strong>
              {instance
                ? `${instance.name} (${instance.numJobs}×${instance.numMachines})`
                : 'Ninguna'}
            </strong>
          </span>
          <span>
            Preferencias: <strong>{preferences.length}</strong>
          </span>
          <span>
            MCP: <strong>{mcpConnected ? 'Conectado' : 'Pendiente'}</strong>
          </span>
        </div>

        <div className="composer-row">
          <textarea
            className="composer-input"
            rows={2}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                dispatchUserText(input);
              }
            }}
            placeholder="Escribe tu consulta sobre la instancia JSSP, preferencias o parámetros KM-GA... (Enter para enviar)"
          />

          {isLoading ? (
            <button
              type="button"
              className="btn btn-danger composer-send"
              onClick={stop}
            >
              <Square size={15} />
              Detener
            </button>
          ) : (
            <button
              type="submit"
              className="btn btn-primary composer-send"
              disabled={!input.trim() || !hasApiKeyConfigured}
            >
              <Send size={15} />
              Enviar
            </button>
          )}
        </div>
      </form>
    </section>
  );
};
