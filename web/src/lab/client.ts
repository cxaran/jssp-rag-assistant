import type { JsspInstance, KmGaParams } from '@jssp/shared';
import type { InstanceInfo, LabOperation, LabResult, RunRecord, RunStatus } from './types';

export const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));
export const shortName = (name: string) =>
  (name.split(/[\\/]/).pop() || name).replace(/\.(txt|dat|jssp)$/i, '');
export const displayName = (instance: JsspInstance) =>
  instance.catalogPath ? shortName(instance.name).toUpperCase() : shortName(instance.name);
export const percent = (value: number) =>
  value.toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' %';

export type Knowledge = { source: string; document: string; section: string; text: string; score: number };
export interface RunList {
  runs: RunRecord[];
  matched: number;
}
export interface Comparison {
  same_instance: boolean;
  warnings: string[];
  config_differences: Record<string, unknown[]>;
  best_makespan: string | null;
}

export async function post<T>(url: string, body: object, signal?: AbortSignal): Promise<T> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data || data.isError) {
    throw new Error(
      data?.error || data?.content?.[0]?.text || 'No se pudo consultar el gateway (' + response.status + ').',
    );
  }
  return data as T;
}

export function laboratory(base: string) {
  function call<T>(name: string, args: object, instance?: JsspInstance, signal?: AbortSignal) {
    return post<T>(base + '/api/lab/kmga_' + name, { args, instance }, signal);
  }
  async function result(run_handle: string, hash: string, signal?: AbortSignal) {
    // Un horario puede ocupar varias páginas de máquinas y de operaciones.
    const operations: LabOperation[] = [];
    let machine_start = 0,
      operation_offset = 0;
    let first: LabResult | undefined;
    do {
      const part = await call<LabResult>(
        'get_run_result',
        {
          run_handle,
          include_schedule: true,
          machine_start,
          machine_limit: 50,
          max_operations: 2000,
          operation_offset,
        },
        undefined,
        signal,
      );
      if (!part.available || !part.feasible || !part.schedule || part.status !== 'OK') {
        throw new Error(part.error || 'La corrida no tiene un horario final validado.');
      }
      if (!hash || part.logical_sha256 !== hash || part.run_handle !== run_handle) {
        throw new Error('La corrida no corresponde a esta instancia. Revisa la huella de los datos.');
      }
      first ??= part;
      const page = part.schedule;
      if (
        page.machine_start !== machine_start ||
        !Number.isInteger(page.machine_limit) ||
        page.machine_limit < 1 ||
        page.total_machines !== first.instance_shape.machines ||
        page.total_operations !== first.instance_shape.operations ||
        !Number.isInteger(page.total_machines) ||
        page.total_machines < 1 ||
        (page.next_operation_offset != null &&
          (!page.operations.length ||
            page.next_operation_offset !== operation_offset + page.operations.length))
      ) {
        throw new Error('El servidor devolvió una página de operaciones inválida.');
      }
      operations.push(...page.operations);
      if (page.next_operation_offset != null) operation_offset = page.next_operation_offset;
      else {
        machine_start += page.machine_limit;
        operation_offset = 0;
      }
    } while (machine_start < first.schedule.total_machines);
    if (
      operations.length !== first.schedule.total_operations ||
      new Set(operations.map((op) => op.job_id + '-' + op.step)).size !== operations.length
    ) {
      throw new Error('Horario incompleto. Vuelve a consultar el resultado.');
    }
    return {
      ...first,
      schedule: { ...first.schedule, operations, truncated: false, next_operation_offset: null },
    };
  }
  return {
    describe: (instance: JsspInstance, signal?: AbortSignal) =>
      call<InstanceInfo>('describe_instance', {}, instance, signal),
    start: (instance: JsspInstance, params: KmGaParams) => call<RunStatus>('start_run', params, instance),
    status: (run_handle: string, signal?: AbortSignal) =>
      call<RunStatus>('get_run_status', { run_handle, wait_seconds: 1 }, undefined, signal),
    cancel: (run_handle: string) => call<RunStatus>('cancel_run', { run_handle }),
    search: (instance?: JsspInstance, signal?: AbortSignal, filters: Record<string, number> = {}) =>
      call<RunList>('search_runs', { order_by: 'recent', limit: 50, ...filters }, instance, signal),
    compare: (a: string, b: string, signal?: AbortSignal) =>
      call<Comparison>('compare_runs', { run_handles: [a, b] }, undefined, signal),
    knowledge: (query: string, signal?: AbortSignal) =>
      call<{ fragments: Knowledge[] }>('search_knowledge', { query, limit: 6 }, undefined, signal),
    result,
  };
}
export type LabApi = ReturnType<typeof laboratory>;
