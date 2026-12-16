import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useChat } from '@ai-sdk/react';
import { DefaultChatTransport } from 'ai';
import { ChartGantt, Folder, Menu, PanelRight, Play, Plus, Settings2, Square, X } from 'lucide-react';
import type { KmGaParams } from '@jssp/shared';
import type { OpenPanel } from '../App';
import type { GatewayHealth } from '../services/api';
import {
  ChatTurn,
  compactTurn,
  ResultMessage,
  Sender,
  stepsOf,
  SuggestedReplies,
  textOf,
} from '../components/ChatPanel';
import { Composer } from './Composer';
import { Context, type Detail } from './Context';
import { RunForm } from './RunForm';
import { ResultCard, downloadCsv } from './ResultCard';
import { useRuns, type UpdateExperiment } from './useRuns';
import { readThread, saveThread } from './storage';
import { displayName, type LabApi } from './client';
import type { ChatMetadata, ChartTab, Experiment, InstanceInfo, Message } from './types';

interface Props {
  api: LabApi;
  experiment: Experiment;
  update: UpdateExperiment;
  health?: GatewayHealth;
  apiKey: string;
  model: string;
  base: string;
  connected: boolean;
  connecting: boolean;
  connect: () => void;
  revision: number;
  openPanel: OpenPanel;
  onNav: () => void;
  onSimilar: (identity: InstanceInfo) => void;
  onInspector: (open: boolean) => void;
  toggleInspector: () => void;
}
const note = (role: 'user' | 'assistant', text: string, run?: string): Message => ({
  id: crypto.randomUUID(),
  role,
  parts: [{ type: 'text', text }],
  metadata: run ? { run } : undefined,
});

export function Workspace({
  api,
  experiment,
  update,
  health,
  apiKey,
  model,
  base,
  connected,
  connecting,
  connect,
  revision,
  openPanel,
  onNav,
  onSimilar,
  onInspector,
  toggleInspector,
}: Props) {
  const { instance, preferences, activeRun, pendingRun } = experiment;
  const lab = useRuns(api, experiment, update, connected);
  const { result, identity, running, refresh } = lab;
  const [detail, showDetail] = useState<Detail>();
  const [inspected, inspect] = useState<ChatMetadata>();
  const [form, setForm] = useState<{ key: string; params?: KmGaParams }>();
  const [input, setInput] = useState('');
  const [saveError, setSaveError] = useState(false);
  const scroll = useRef<HTMLDivElement>(null);
  const runCard = useRef<HTMLDivElement>(null);
  const hasKey = Boolean(apiKey.trim() || health?.hasDefaultApiKey);
  const [saved] = useState(() => readThread(experiment.id));
  const transport = useMemo(
    () =>
      new DefaultChatTransport<Message>({
        api: base + '/api/chat',
        // Vuelve a recuperar las fuentes en el gateway, sin reenviar instantáneas o herramientas pasadas.
        prepareSendMessagesRequest: ({ messages, body }) => ({
          body: {
            ...body,
            messages: messages
              .filter((m) => textOf(m).trim())
              .slice(-32)
              .map((m) => ({
                id: m.id,
                role: m.role,
                parts: [{ type: 'text', text: textOf(m) }],
              })),
          },
        }),
      }),
    [base],
  );
  const { messages, setMessages, sendMessage, status, stop, error, clearError } = useChat<Message>({
    id: experiment.id,
    transport,
    messages: saved,
  });
  const busy = status === 'submitted' || status === 'streaming';
  const runBusy = lab.starting || !!pendingRun;
  const name = displayName(instance);
  const latest = [...messages].reverse().find((m) => m.metadata?.ragContext)?.metadata;
  const lastRunIndex = messages.map((m) => m.metadata?.run).lastIndexOf(result?.run_handle ?? '');
  const lastLinked = useRef<string | undefined>(undefined);
  const lastProposal = useRef<string | undefined>(saved.at(-1)?.id);
  const bottom = useCallback(
    () =>
      requestAnimationFrame(() => {
        if (scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight;
      }),
    [],
  );
  useEffect(
    () => () => {
      void stop();
    },
    [stop],
  );
  const seen = useRef(revision);
  useEffect(() => {
    if (revision !== seen.current) {
      seen.current = revision;
      refresh();
    }
  }, [revision, refresh]);
  useEffect(() => {
    if (!busy) setSaveError(!saveThread(experiment.id, messages.map(compactTurn)));
    if (busy) bottom();
  }, [messages, busy, experiment.id, bottom]);
  useEffect(() => {
    if (!result || busy || lastLinked.current === result.run_handle) return;
    lastLinked.current = result.run_handle;
    if (lastRunIndex === -1) {
      const text =
        name +
        ' · ' +
        result.config.variant +
        ' · ' +
        result.config.mix +
        ' · Cmax ' +
        result.final.makespan +
        ' · corrida ' +
        result.run_handle;
      setMessages((prev) => [...prev, note('assistant', text, result.run_handle)]);
    }
    requestAnimationFrame(() => runCard.current?.scrollIntoView({ block: 'nearest' }));
  }, [result, busy, setMessages, name, lastRunIndex]);
  useEffect(() => {
    const last = messages.at(-1);
    if (busy || !last || last.role !== 'assistant' || last.id === lastProposal.current) return;
    lastProposal.current = last.id;
    const proposal = stepsOf(last).find((t) => t.params);
    if (proposal) setForm({ key: last.id, params: proposal.params });
  }, [busy, messages]);
  useEffect(() => {
    if (form || pendingRun || lab.error || error) bottom();
  }, [form, pendingRun, lab.error, error, bottom]);

  const show = (value?: Detail) => {
    inspect(undefined);
    showDetail(value);
  };
  const review = (params?: KmGaParams) => {
    show();
    if (window.innerWidth <= 1110) onInspector(false);
    if (runBusy) {
      bottom();
      return;
    }
    setForm({ key: crypto.randomUUID(), params: params ?? result?.config ?? experiment.params });
  };
  const go = (id: string) => {
    show();
    if (window.innerWidth <= 1110) onInspector(false);
    lab.open(id);
    if (id === result?.run_handle) runCard.current?.scrollIntoView({ block: 'nearest' });
  };
  const submit = async (params: KmGaParams) => {
    if (await lab.run(params)) {
      setForm(undefined);
      setMessages((prev) => [
        ...prev,
        note(
          'user',
          'Ejecutar ' +
            name +
            ' con ' +
            params.variant +
            ', mezcla ' +
            params.mix +
            ', población ' +
            params.n +
            ', ' +
            params.g +
            ' generaciones y semilla ' +
            params.seed +
            '.',
        ),
      ]);
    }
  };
  function send(text: string) {
    if (busy) return;
    if (!hasKey) {
      setInput(text);
      openPanel('settings');
      return;
    }
    clearError();
    setInput('');
    void sendMessage(
      { text },
      {
        headers: apiKey.trim() ? { 'x-gemini-api-key': apiKey.trim() } : undefined,
        body: {
          reviewActions: true,
          activeRunHandle: result?.run_handle,
          instance,
          preferences,
          kmGaParams: result?.config ?? experiment.params,
          model,
        },
      },
    );
  }
  function ask(text: string) {
    if (hasKey) {
      send(text);
      return;
    }
    if (!result) return;
    if (text.includes('población')) {
      show('mix');
      return;
    }
    const answer = result.last_operations
      .map(
        (op) =>
          'El trabajo **J' +
          op.job_id +
          '** termina en M' +
          op.machine +
          '. Su operación ' +
          op.step +
          ' ocupa el intervalo de ' +
          op.start +
          ' a ' +
          op.end +
          '.',
      )
      .join(' ');
    setMessages((prev) => [
      ...prev,
      note('user', text),
      note('assistant', answer + '\n\nFuente local · ' + result.run_handle),
    ]);
    bottom();
  }
  function chart(tab: ChartTab) {
    lab.setTab(tab);
    if (tab === 'compare' && !lab.comparison && !lab.comparing) {
      const candidates = lab.records.filter((item) => item.run_handle !== result?.run_handle);
      if (candidates.length === 1) void lab.compare(candidates[0].run_handle);
      else show('compare');
    }
  }
  function command(cmd: string, query: string) {
    if (cmd === '/instancia') return openPanel('instance', query);
    if (cmd === '/configurar' || cmd === '/ejecutar') return review();
    if (cmd === '/preferencias') return show('preferences');
    if (cmd === '/buscar') return openPanel('knowledge', query || undefined);
    if (cmd === '/fuentes') {
      if (latest) return show('evidence');
      if (result) return onInspector(true);
      return openPanel('knowledge');
    }
    if (!connected) {
      openPanel('settings');
      return;
    }
    if (cmd === '/similares') {
      if (identity) onSimilar(identity);
      else lab.setError('Primero verifica la identidad de la instancia con MCP.');
      return;
    }
    if (cmd === '/estado') {
      if (pendingRun) {
        refresh();
        bottom();
      } else show(result ? 'trace' : 'history');
      return;
    }
    if (!result) {
      show('history');
      return;
    }
    if (cmd === '/exportar') {
      if (lab.tab === 'compare' && !lab.comparison) show('compare');
      else downloadCsv(lab.tab, result, lab.comparison);
      return;
    }
    chart(cmd === '/comparar' ? 'compare' : cmd === '/convergencia' ? 'line' : 'gantt');
    runCard.current?.scrollIntoView({ block: 'nearest' });
  }
  function resultView() {
    if (!result) return null;
    return (
      <div ref={runCard} key={result.run_handle}>
        <ResultMessage result={result} show={show} review={() => review()}>
          {lab.tab === 'compare' && lab.comparing && <p role="status">Verificando las dos corridas…</p>}
          {lab.tab === 'compare' &&
            lab.report?.warnings.map((w, i) => (
              <p className="alert alert-warn" key={i}>
                {w}
              </p>
            ))}
          <ResultCard
            result={result}
            comparison={lab.comparison}
            tab={lab.tab}
            onTab={chart}
            onCompare={() => show('compare')}
            onOpen={go}
          />
        </ResultMessage>
        <SuggestedReplies
          replies={['¿Qué trabajo termina al final?', '¿Cómo se inició la población?']}
          onPick={ask}
          disabled={busy}
        />
      </div>
    );
  }
  const showIntro = !form && !runBusy && !messages.length && !result;
  return (
    <>
      <main>
        <header className="head">
          <button className="icon show-nav" aria-label="Experimentos" onClick={onNav}>
            <Menu size={18} />
          </button>
          <Folder size={17} className="muted hide-xs" />
          <h1 title={instance.name}>
            {name}
            {result ? ' / ' + result.config.variant : ''}
          </h1>
          <span className="slash">/</span>
          <span className="dims">
            {instance.numJobs} trabajos × {instance.numMachines} máquinas
          </span>
          <span className="grow" />
          {(result || messages.length > 0) && !form && (
            <button
              className="icon"
              aria-label="Nueva corrida"
              title="Nueva corrida"
              disabled={runBusy}
              onClick={() => review()}
            >
              <Plus size={18} />
            </button>
          )}
          <button className="icon" onClick={() => openPanel('settings')} aria-label="Configurar Gemini y MCP">
            <Settings2 size={17} />
          </button>
          <button className="b" onClick={toggleInspector}>
            <PanelRight size={16} />
            Contexto
          </button>
        </header>
        <div id="scroll" ref={scroll}>
          <div id="feed">
            {showIntro && (
              <div className="welcome">
                <div className="welcome-icon">
                  <ChartGantt size={27} />
                </div>
                <h2>Explora {name}</h2>
                <p>
                  {instance.metrics.totalOperations} operaciones en {instance.numMachines} máquinas.{' '}
                  {connected
                    ? 'Prepara una corrida o recupera un horario de esta instancia.'
                    : 'Conecta el servidor local para optimizar y consultar corridas anteriores.'}
                </p>
                <div className="flex wrap">
                  {!connected && (
                    <button className="primary" disabled={connecting} onClick={connect}>
                      {connecting ? 'Conectando…' : 'Conectar MCP local'}
                    </button>
                  )}
                  <button className={connected ? 'primary' : 'b'} onClick={() => review()}>
                    <Play size={15} />
                    Configurar corrida
                  </button>
                  <button className="b" onClick={() => show('identity')}>
                    Ver instancia
                  </button>
                </div>
                {lab.reading && <p role="status">Consultando el historial…</p>}
                {hasKey && (
                  <SuggestedReplies
                    replies={[
                      'Analiza las cargas por máquina.',
                      'Propón parámetros de KM-GA para esta instancia.',
                    ]}
                    onPick={send}
                  />
                )}
              </div>
            )}
            {messages.map((message, i) =>
              i === lastRunIndex && result ? (
                resultView()
              ) : (
                <ChatTurn
                  key={message.id}
                  message={message}
                  busy={busy}
                  open={go}
                  review={review}
                  edit={(text) => {
                    setInput(text);
                    document.querySelector<HTMLTextAreaElement>('.compose textarea')?.focus();
                  }}
                  inspect={(meta) => {
                    inspect(meta);
                    showDetail('evidence');
                  }}
                />
              ),
            )}
            {result && lastRunIndex < 0 && resultView()}
            {activeRun && !result && connected && !lab.error && (
              <p className="small">Recuperando horario y convergencia…</p>
            )}
            {status === 'submitted' && (
              <p className="small" role="status">
                Consultando fuentes y modelo…
              </p>
            )}
            {form && (
              <RunForm
                key={form.key}
                instance={instance}
                initial={form.params}
                busy={busy || runBusy || connecting}
                canRun={connected && !!identity}
                onRun={submit}
                onConnect={connected ? refresh : connect}
                onClose={() => setForm(undefined)}
              />
            )}
            {runBusy && (
              <section className="progress" role="status">
                <Sender />
                <h3>
                  {!connected
                    ? 'Conecta MCP para reanudar el seguimiento'
                    : lab.pollFailed
                      ? 'Estado de la corrida sin confirmar'
                      : lab.cancelling
                        ? 'Cancelando…'
                        : running?.stage || 'Preparando corrida…'}
                </h3>
                <progress
                  max={running?.progress?.max_generation || 1}
                  value={running?.progress?.generation ?? undefined}
                />
                <p>
                  Generación {running?.progress?.generation ?? '—'} /{' '}
                  {running?.progress?.max_generation ?? '—'} · Mejor Cmax provisional{' '}
                  {running?.progress?.best_makespan ?? '—'}
                </p>
                <small>{pendingRun}</small>
                {!connected ? (
                  <button className="b" disabled={connecting} onClick={connect}>
                    {connecting ? 'Conectando…' : 'Conectar MCP local'}
                  </button>
                ) : lab.pollFailed ? (
                  <>
                    <p>Si dejas de seguir la corrida, el optimizador puede continuar en el servidor.</p>
                    <div className="flex wrap">
                      <button className="b" onClick={refresh}>
                        Consultar estado
                      </button>
                      <button
                        className="b"
                        onClick={() => {
                          update({ pendingRun: undefined });
                          lab.setError('');
                        }}
                      >
                        Dejar de seguir
                      </button>
                    </div>
                  </>
                ) : (
                  pendingRun && (
                    <button className="b" disabled={lab.cancelling || !connected} onClick={lab.cancel}>
                      <Square size={15} />
                      Cancelar corrida
                    </button>
                  )
                )}
              </section>
            )}
            {lab.error && (
              <div role="alert" className="alert alert-error">
                {lab.error}
                <div className="flex">
                  {!lab.pollFailed && <button onClick={refresh}>Volver a consultar</button>}
                  <button aria-label="Cerrar error" onClick={() => lab.setError('')}>
                    <X size={15} />
                  </button>
                </div>
              </div>
            )}
            {saveError && (
              <div role="alert" className="alert alert-warn">
                No se pudo guardar el hilo en este navegador.
              </div>
            )}
            {error && (
              <div className="alert alert-error" role="alert">
                {error.message}
                <button onClick={clearError}>Cerrar</button>
              </div>
            )}
          </div>
        </div>
        <Composer
          value={input}
          change={setInput}
          send={send}
          stop={stop}
          loading={busy}
          label={name + (result ? ' · ' + result.config.mix : '')}
          model={model}
          hasKey={hasKey}
          onSettings={() => openPanel('settings')}
          onCommand={command}
          context={() => show('identity')}
        />
      </main>
      <Context
        experiment={experiment}
        api={api}
        lab={lab}
        connected={connected}
        update={update}
        metadata={inspected ?? latest}
        detail={detail}
        show={show}
        closePanel={() => onInspector(false)}
        review={() => review()}
        go={go}
        connect={connect}
      />
    </>
  );
}
