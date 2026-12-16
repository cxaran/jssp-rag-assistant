import { useRef, useState, type KeyboardEvent } from 'react';
import { ArrowUp, Folder, Slash, Square } from 'lucide-react';
import { commands, parseComposerPalette } from './commands';

type Props = {
  value: string;
  change: (text: string) => void;
  send: (text: string) => void;
  stop: () => void;
  loading: boolean;
  label: string;
  model: string;
  hasKey: boolean;
  onSettings: () => void;
  onCommand: (command: string, query: string) => void;
  context: () => void;
};
export function Composer({
  value,
  change,
  send,
  stop,
  loading,
  label,
  model,
  hasKey,
  onSettings,
  onCommand,
  context,
}: Props) {
  const [menu, toggle] = useState(false);
  const [index, highlight] = useState(0);
  const input = useRef<HTMLTextAreaElement>(null);
  const palette = parseComposerPalette(value.trimStart());
  const items = palette?.matches ?? commands;
  function choose(name: string) {
    onCommand(name, palette?.query ?? '');
    if (palette) change('');
    toggle(false);
  }
  function submit() {
    if (loading || !value.trim()) return;
    if (palette && items.length) {
      choose((items[index] ?? items[0])[0]);
      return;
    }
    toggle(false);
    send(value.trim());
  }
  function handleKey(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Escape') toggle(false);
    if (menu && items.length && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      e.preventDefault();
      const next = (index + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
      highlight(next);
      document.getElementById('cmd-' + next)?.scrollIntoView({ block: 'nearest' });
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      submit();
    }
  }
  return (
    <form
      className="compose"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) toggle(false);
      }}
    >
      {menu && items.length > 0 && (
        <div className="menu" aria-label="Comandos" id="palette">
          {items.map(([name, description], i) => (
            <button
              id={'cmd-' + i}
              key={name}
              type="button"
              className={index === i ? 'on' : ''}
              onClick={() => choose(name)}
            >
              <b>{name}</b>
              {description}
            </button>
          ))}
        </div>
      )}
      <div className="inputbox">
        <textarea
          ref={input}
          placeholder="Pregunta por la corrida o escribe /"
          aria-label="Mensaje para el asistente"
          rows={Math.min(4, value.split('\n').length)}
          value={value}
          onKeyDown={handleKey}
          onChange={(e) => {
            change(e.target.value);
            highlight(0);
            toggle(e.target.value.startsWith('/'));
          }}
        />
        <div className="flex">
          <button
            className="pill"
            type="button"
            aria-expanded={menu}
            onClick={() => {
              highlight(0);
              toggle(!menu);
              input.current?.focus();
            }}
          >
            <Slash size={14} />
            Comandos
          </button>
          <button className="pill" type="button" onClick={context}>
            <Folder size={14} />
            <span>{label}</span>
          </button>
          <span className="grow" />
          <button className="small provider" type="button" onClick={onSettings}>
            {hasKey ? model : 'Configurar Gemini'}
          </button>
          {loading ? (
            <button className="primary send" type="button" aria-label="Detener respuesta" onClick={stop}>
              <Square size={15} />
            </button>
          ) : (
            <button
              className="primary send"
              aria-label="Enviar consulta"
              disabled={!value.trim()}
              type="submit"
            >
              <ArrowUp size={19} />
            </button>
          )}
        </div>
      </div>
      <div className="disclaimer">
        {hasKey
          ? 'Comprueba las fuentes y los resultados del optimizador.'
          : 'Las corridas y los comandos funcionan sin clave de Gemini.'}
      </div>
    </form>
  );
}
