import type { ReactNode } from 'react';
import { getToolOrDynamicToolName, isToolOrDynamicToolUIPart } from 'ai';
import { BookOpen, Check, ChevronRight, ListChecks, SlidersHorizontal, Sparkles } from 'lucide-react';
import type { KmGaParams } from '@jssp/shared';
import { MessageActions } from '../lab/MessageActions';
import type { ChatMetadata, LabResult, Message, ToolStep } from '../lab/types';
import { percent } from '../lab/client';
import type { Detail } from '../lab/Context';

import { RichText } from '../lab/RichText';

export function textOf(msg: Message) {
  return msg.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n');
}
export function stepsOf(msg: Message): ToolStep[] {
  if (msg.metadata?.steps) return msg.metadata.steps;
  return msg.parts.filter(isToolOrDynamicToolUIPart).map((p) => {
    const name = getToolOrDynamicToolName(p);
    const response =
      p.state === 'output-available' ? (p.output as Record<string, unknown> | undefined) : undefined;
    const failed =
      p.state === 'output-error' ||
      p.state === 'output-denied' ||
      response?.isError === true ||
      response?.valid === false;
    const payload = p.state === 'output-error' ? p.errorText : (response ?? p.input);
    return {
      name,
      state: failed ? 'error' : p.state === 'output-available' ? 'done' : 'working',
      preview: (JSON.stringify(payload, null, 2) || '').slice(0, 3500),
      params: name === 'prepare_kmga_config' ? (response?.params as KmGaParams) : undefined,
      handle: name === 'kmga_get_run_result' && response?.feasible ? String(response.run_handle) : undefined,
    };
  });
}
export function compactTurn(message: Message): Message {
  const steps = stepsOf(message).filter((step) => step.state !== 'working');
  return {
    id: message.id,
    role: message.role,
    parts: [{ type: 'text', text: textOf(message) }],
    metadata: { ...message.metadata, steps },
  };
}
export function Sender({ children }: { children?: ReactNode }) {
  return (
    <div className="sender">
      <span className="brand">
        <Sparkles size={17} />
      </span>
      <b>Asistente JSSP</b>
      {children}
    </div>
  );
}

// Adaptación de GeneratedUi.SuggestedRepliesView y TurnToolCalls de MediCopilot.
export function SuggestedReplies({
  replies,
  onPick,
  disabled,
}: {
  replies: string[];
  onPick: (text: string) => void;
  disabled?: boolean;
}) {
  return (
    <div className="suggest">
      {replies.map((reply) => (
        <button type="button" key={reply} disabled={disabled} onClick={() => onPick(reply)}>
          {reply}
        </button>
      ))}
    </div>
  );
}
interface ChatTurnProps {
  message: Message;
  busy: boolean;
  review: (params: KmGaParams) => void;
  open: (handle: string) => void;
  edit: (text: string) => void;
  inspect: (meta: ChatMetadata) => void;
}
export function ChatTurn({ message, busy, review, open, edit, inspect }: ChatTurnProps) {
  const text = textOf(message),
    steps = stepsOf(message),
    metadata = message.metadata;
  const nErrors = steps.filter((t) => t.state === 'error').length;
  const preparing = steps.some((t) => t.state === 'working');
  const user = message.role === 'user';
  if (metadata?.run)
    return (
      <div className="previous-run">
        <button className="b" title={text} onClick={() => open(metadata.run!)}>
          <ListChecks size={16} />
          {text.replace(metadata.run, metadata.run.slice(0, 8))}
          <ChevronRight size={14} />
        </button>
      </div>
    );
  return (
    <article className={'turn ' + (user ? 'person' : 'assistant')}>
      {user ? (
        <div className="ask">{text}</div>
      ) : (
        <>
          <Sender />
          {steps.length > 0 && (
            <details className={'step-list ' + (nErrors ? 'failed' : '')} open={preparing || nErrors > 0}>
              <summary>
                <ListChecks size={15} />
                {steps.length} {steps.length === 1 ? 'paso' : 'pasos'}{' '}
                {preparing
                  ? 'en curso'
                  : nErrors
                    ? '· ' + nErrors + ' con error'
                    : steps.length === 1
                      ? 'completado'
                      : 'completados'}
                <ChevronRight size={14} />
              </summary>
              {steps.map((step, i) => (
                <details key={i}>
                  <summary>
                    {step.name} ·{' '}
                    {step.state === 'done' ? 'Completado' : step.state === 'error' ? 'Error' : 'Ejecutando'}
                  </summary>
                  <pre className="details">{step.preview}</pre>
                </details>
              ))}
            </details>
          )}
          {text && <RichText text={text} />}
          {steps.map((step, i) =>
            step.params ? (
              <button key={i} className="b" disabled={busy} onClick={() => review(step.params!)}>
                <SlidersHorizontal size={15} />
                Revisar propuesta de KM-GA
              </button>
            ) : step.handle ? (
              <button className="b" key={i} onClick={() => open(step.handle!)}>
                Abrir horario {step.handle.slice(0, 8)}
              </button>
            ) : null,
          )}
          {metadata?.ragContext && (
            <button className="small ink" onClick={() => inspect(metadata)}>
              <BookOpen size={14} />
              {metadata.ragContext.snippets.length} fuentes · {metadata.inputTokens} tokens de entrada ·{' '}
              {metadata.cachedTokens} en caché
            </button>
          )}
        </>
      )}
      {!!text && (
        <MessageActions
          variant={user ? 'user' : 'agent'}
          text={text}
          onEdit={user ? () => edit(text) : undefined}
          disabled={busy}
        />
      )}
    </article>
  );
}

export function ResultMessage({
  result,
  show,
  children,
  review,
}: {
  result: LabResult;
  show: (panel: Detail) => void;
  children: ReactNode;
  review: () => void;
}) {
  const cite = (id: Detail, n: number) => (
    <button className="cite" onClick={() => show(id)} aria-label={'Abrir fuente ' + n}>
      {n}
    </button>
  );
  return (
    <article className="result-turn">
      <Sender>
        <span className="status">
          <Check size={13} />
          Factible
        </span>
      </Sender>
      <p className="txt">
        El horario termina en <strong>{result.final.makespan} unidades de tiempo</strong>
        {cite('schedule', 1)}.{' '}
        {result.reference && result.gap_reference_percent != null && (
          <>
            Frente {result.reference.kind === 'optimum' ? 'al óptimo de' : 'a la cota superior de'}{' '}
            <span className="keep">
              {result.reference.value}
              {cite('reference', 2)}
            </span>
            , la brecha es del{' '}
            <span className="keep">
              <strong>{percent(result.gap_reference_percent)}</strong>
              {cite('gap', 3)}.
            </span>
          </>
        )}
      </p>
      {children}
      <div className="act">
        <button onClick={() => show('trace')}>
          <ListChecks size={15} />
          Ver pasos
          <ChevronRight size={13} />
        </button>
        <button onClick={review}>
          <SlidersHorizontal size={15} />
          Parámetros
        </button>
        <button onClick={() => show('schedule')}>
          <BookOpen size={15} />
          Corrida {result.run_handle.slice(0, 8)}
        </button>
      </div>
    </article>
  );
}
