import { parseJsspInstance, type JsspInstance } from '@jssp/shared';
import type { Experiment, Message } from './types';

// El índice guarda solo el texto reproducible. No se duplican horarios de SQLite ni credenciales.
const prefix = 'jssp-lab:v1:';
export function read<T>(key: string, fallback: T): T {
  try {
    return JSON.parse(localStorage.getItem(prefix + key) ?? 'null') ?? fallback;
  } catch {
    return fallback;
  }
}
export function save(key: string, value: unknown) {
  try {
    localStorage.setItem(prefix + key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}
export function loadExperiments(): Experiment[] {
  const values = read<Experiment[]>('experiments', []);
  if (!Array.isArray(values)) return [];
  return values.flatMap((item) => {
    if (!item?.id || !item.instance?.rawCanonical) return [];
    const parsed = parseJsspInstance(item.instance.rawCanonical, item.instance.name);
    if (!parsed.instance) return [];
    const instance = parsed.instance;
    if (item.instance.catalogPath) instance.catalogPath = item.instance.catalogPath;
    return [{ ...item, instance, preferences: Array.isArray(item.preferences) ? item.preferences : [] }];
  });
}
export function saveExperiments(items: Experiment[]) {
  return save(
    'experiments',
    items.map(({ instance, ...rest }) => ({
      ...rest,
      instance: {
        name: instance.name,
        rawCanonical: instance.rawCanonical,
        catalogPath: instance.catalogPath,
      },
    })),
  );
}
export function matchingExperiment(items: Experiment[], instance: JsspInstance) {
  return items.find(
    (item) =>
      item.instance.rawCanonical === instance.rawCanonical &&
      item.instance.catalogPath === instance.catalogPath &&
      item.instance.name === instance.name,
  );
}

// Patrón de chat-persistence de MediCopilot: las acciones resueltas se restauran como
// vistas previas. Una recarga nunca vuelve a despachar una herramienta.
export function readThread(id: string): Message[] {
  const messages = read<Message[]>('thread:' + id, []);
  return Array.isArray(messages) ? messages.filter((m) => m?.id && Array.isArray(m.parts)) : [];
}
export function saveThread(id: string, messages: Message[]) {
  return save('thread:' + id, messages.slice(-80));
}
export function removeThread(id: string) {
  try {
    localStorage.removeItem(prefix + 'thread:' + id);
  } catch {
    /* almacenamiento no disponible */
  }
}
