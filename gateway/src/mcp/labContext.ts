import fs from 'node:fs';
import path from 'node:path';
import { parseJsspInstance, type JsspInstance } from '@jssp/shared';
import type { McpClientManager } from './mcpManager.js';

export const LAB_TOOLS = new Set([
  'kmga_describe_instance', 'kmga_start_run', 'kmga_get_run_status', 'kmga_get_run_result',
  'kmga_cancel_run', 'kmga_search_runs', 'kmga_compare_runs', 'kmga_search_knowledge',
]);
export const MUTATING_TOOLS = new Set(['kmga_start_run', 'kmga_cancel_run']);
export type Args = Record<string, unknown>;
export interface InstanceIdentity { logical_sha256: string; instance: string; origin: string }
export class LabError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

export function isRecord(value: unknown): value is Args {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Reconstruct derived metrics from the source. A client cannot declare an arbitrary path to be a catalog entry. */
export function bindInstance(value: unknown, samplesDir: string): JsspInstance | null {
  if (value == null) return null;
  if (!isRecord(value) || typeof value.name !== 'string' || typeof value.rawCanonical !== 'string') {
    throw new LabError(400, 'La instancia debe incluir nombre y texto canónico.');
  }
  const name = path.posix.basename(value.name.replaceAll('\\', '/')).slice(0, 128);
  const parsed = parseJsspInstance(value.rawCanonical, name);
  if (!parsed.instance || !parsed.ok) throw new LabError(400, 'El texto de la instancia no es válido.');
  if (value.catalogPath === undefined) return parsed.instance;
  if (typeof value.catalogPath !== 'string' || !/^[a-z0-9_-]+\/[a-z0-9_-]+\.txt$/i.test(value.catalogPath)) {
    throw new LabError(400, 'Ruta de catálogo no válida.');
  }
  let catalog: { path: string }[];
  try {
    catalog = JSON.parse(fs.readFileSync(path.join(samplesDir, 'classical.json'), 'utf8'));
  } catch {
    throw new LabError(503, 'No se pudo cargar el catálogo local.');
  }
  if (!catalog.some((entry) => entry.path === value.catalogPath)) {
    throw new LabError(400, 'La instancia seleccionada no figura en el catálogo.');
  }
  let text: string;
  try {
    text = fs.readFileSync(path.join(samplesDir, value.catalogPath), 'utf8');
  } catch {
    throw new LabError(503, 'La fuente de esta instancia no está disponible.');
  }
  const official = parseJsspInstance(text, value.catalogPath).instance;
  if (!official || official.rawCanonical !== parsed.instance.rawCanonical) {
    throw new LabError(409, 'El contenido no coincide con la versión del catálogo.');
  }
  return { ...official, catalogPath: value.catalogPath };
}

export function instanceArguments(instance: JsspInstance): Args {
  if (instance.catalogPath) return { instance: instance.catalogPath };
  const label = path.parse(instance.name).name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9_.-]+/g, '-').replace(/^[^A-Za-z0-9]+/, '').slice(0, 64);
  return { instance: label || 'instancia', instance_text: instance.rawCanonical };
}

export function validIdentity(value: unknown): value is InstanceIdentity {
  return isRecord(value) && typeof value.logical_sha256 === 'string' && /^[a-f0-9]{64}$/i.test(value.logical_sha256);
}

export type LabClient = Pick<McpClientManager, 'hasTool' | 'callToolJson'>;

/** Scope each action and retrieval to the user's selection and resolve its identity once per request. */
export class LabContext {
  private described?: Promise<InstanceIdentity>;
  constructor(readonly mcp: LabClient, readonly instance: JsspInstance | null) {}

  describe(): Promise<InstanceIdentity> {
    if (!this.instance) throw new LabError(400, 'Selecciona una instancia.');
    const args = instanceArguments(this.instance);
    this.described ??= this.mcp.callToolJson<InstanceIdentity>('kmga_describe_instance', args).then((identity) => {
      if (!validIdentity(identity)) throw new LabError(502, 'MCP no devolvió una huella de instancia válida.');
      return identity;
    });
    return this.described;
  }

  async call(name: string, args: Args): Promise<Args> {
    if (!LAB_TOOLS.has(name)) throw new LabError(404, 'Herramienta de laboratorio desconocida.');
    if (!this.mcp.hasTool(name)) throw new LabError(503, 'Herramienta no disponible. Comprueba la conexión MCP.');
    if (this.instance && name === 'kmga_describe_instance') return { ...await this.describe() };
    let input = { ...args };
    if (this.instance && name === 'kmga_start_run') {
      delete input.instance;
      delete input.instance_text;
      input = { ...input, ...instanceArguments(this.instance) };
    }
    if (this.instance && name === 'kmga_search_runs') {
      const identity = await this.describe();
      delete input.instance;
      input.logical_sha256 = identity.logical_sha256;
    }
    if (this.instance && name === 'kmga_cancel_run') {
      await this.call('kmga_get_run_status', { run_handle: args.run_handle });
    }
    const response = await this.mcp.callToolJson<Args>(name, input);
    if (this.instance && (name === 'kmga_get_run_result' || name === 'kmga_get_run_status')) {
      if (response.logical_sha256 !== (await this.describe()).logical_sha256) {
        throw new LabError(409, 'La corrida no corresponde al contenido de la instancia activa.');
      }
    }
    return response;
  }
}
