import type {
  JsspInstance,
  KmGaSolutionSummary,
  OperatorPreference,
  RagContextBundle,
  RagRetrievedSnippet,
} from '@jssp/shared';
import { LabContext, type LabClient } from '../mcp/labContext.js';

type RagStatus = RagContextBundle['status'];

export interface RagService {
  readonly status: RagStatus;
  retrieveContext(input: {
    query: string;
    instance?: JsspInstance | null;
    preferences?: OperatorPreference[];
    lab?: LabContext;
    activeRunHandle?: string;
  }): Promise<RagContextBundle>;
  saveSolution(
    instanceName: string,
    solution: KmGaSolutionSummary,
  ): Promise<void>;
  getHealth(): { enabled: boolean; status: RagStatus; message: string };
}

/**
 * Implementación vacía: no recupera nada. Sirve para pruebas y para ejecutar el
 * gateway sin ningún servicio de recuperación.
 */
export class StubRagService implements RagService {
  readonly status = 'stub_round_1' as const;

  async retrieveContext(): Promise<RagContextBundle> {
    return {
      enabled: false,
      status: this.status,
      snippets: [],
    };
  }

  async saveSolution(): Promise<void> {
    // Sin almacenamiento.
  }

  getHealth() {
    return {
      enabled: false,
      status: this.status,
      message: 'RAG desactivado.',
    };
  }
}

const KNOWLEDGE_TOOL = 'kmga_search_knowledge';
const RUNS_TOOL = 'kmga_search_runs';
const KNOWLEDGE_LIMIT = 3;
const HISTORY_LIMIT = 3;

interface KnowledgeResult {
  fragments: Array<{ source: string; document: string; section: string; score: number; text: string }>;
}

interface RunsResult {
  matched: number;
  runs: Array<{
    run_handle: string;
    instance: string;
    variant: string;
    mix: string;
    n: number;
    g: number;
    seed: number;
    makespan: number | null;
    reference_value: number | null;
    gap_reference_percent: number | null;
    seconds: number | null;
  }>;
}

/** `abz/abz5.txt` o `ft06.txt` → `abz5`, `ft06`: el nombre con que el catálogo conoce la instancia. */
export function catalogName(instanceName: string): string {
  const file = instanceName.replace(/\\/g, '/').split('/').pop() ?? instanceName;
  return file.replace(/\.[^.]+$/, '');
}

/**
 * Recuperación a través del servidor MCP de KM-GA, que es donde viven la base de
 * conocimiento y la base de soluciones.
 *
 * - RAG de entrada: fragmentos de la base de conocimiento pertinentes a la pregunta.
 * - RAG de salida: las mejores corridas registradas de la instancia activa.
 *
 * Cada fragmento conserva su procedencia (archivo y sección, o identificador de
 * corrida) para que la respuesta pueda citarla. Si el servidor no está conectado o
 * falla, el chat sigue funcionando sin contexto recuperado.
 */
export class McpRagService implements RagService {
  constructor(private readonly mcp: LabClient) {}

  get status(): RagStatus {
    return [KNOWLEDGE_TOOL, RUNS_TOOL, 'kmga_get_run_result'].some((name) => this.mcp.hasTool(name))
      ? 'active' : 'unavailable';
  }

  async retrieveContext(input: {
    query: string;
    instance?: JsspInstance | null;
    lab?: LabContext;
    activeRunHandle?: string;
  }): Promise<RagContextBundle> {
    if (this.status !== 'active') {
      return { enabled: false, status: 'unavailable', snippets: [], warnings: ['La recuperación documental requiere la conexión MCP.'] };
    }
    const lab = input.lab ?? new LabContext(this.mcp, input.instance ?? null);
    const results = await Promise.allSettled([
      this.retrieveKnowledge(input.query),
      this.retrieveHistory(lab),
      this.retrieveActiveRun(lab, input.activeRunHandle),
    ]);
    const snippets: RagRetrievedSnippet[] = [];
    const warnings: string[] = [];
    const messages = [
      'No se pudo consultar la base documental.',
      'No se pudo verificar o recuperar el historial de la instancia activa.',
      'No se pudo verificar la corrida seleccionada para esta instancia.',
    ];
    for (const [index, result] of results.entries()) {
      if (result.status === 'fulfilled') snippets.push(...result.value);
      else warnings.push(messages[index]);
    }
    return { enabled: true, status: 'active', snippets, warnings };
  }

  private async retrieveKnowledge(query: string): Promise<RagRetrievedSnippet[]> {
    if (!query.trim()) return [];
    const found = await this.mcp.callToolJson<KnowledgeResult>(KNOWLEDGE_TOOL, {
      query: query.slice(0, 500),
      limit: KNOWLEDGE_LIMIT,
    });
    return found.fragments.map((fragment) => ({
      source: 'knowledge',
      title: `${fragment.document} · ${fragment.section}`,
      content: fragment.text,
      score: fragment.score,
      reference: `${fragment.source} § ${fragment.section}`,
    }));
  }

  private async retrieveHistory(lab: LabContext): Promise<RagRetrievedSnippet[]> {
    if (!lab.instance) return [];
    const found = await lab.call(RUNS_TOOL, {
      order_by: 'makespan',
      limit: HISTORY_LIMIT,
    }) as unknown as RunsResult;
    return found.runs.map((run, index) => {
      const gap = run.gap_reference_percent !== null && run.reference_value !== null
        ? `, ${run.gap_reference_percent.toFixed(2)} % sobre la referencia ${run.reference_value}` : '';
      const seconds = run.seconds !== null ? `, tiempo ${run.seconds.toFixed(2)} s` : '';
      return {
        source: 'solution_history',
        title: `Corrida registrada ${index + 1} de ${found.matched} para ${run.instance}`,
        content: `${run.variant}, mezcla ${run.mix}, n=${run.n}, g=${run.g}, semilla ${run.seed}: ` +
          `makespan ${run.makespan}${gap}${seconds}.`,
        score: 1,
        reference: `corrida ${run.run_handle}`,
      };
    });
  }

  private async retrieveActiveRun(lab: LabContext, handle?: string): Promise<RagRetrievedSnippet[]> {
    if (!handle) return [];
    if (!lab.instance || !/^[a-f0-9]{32}$/i.test(handle)) throw new Error('Corrida sin instancia verificable.');
    const run = await lab.call('kmga_get_run_result', { run_handle: handle });
    if (run.run_handle !== handle) throw new Error('Identificador de corrida diferente.');
    const metrics = Object.fromEntries(['instance', 'logical_sha256', 'origin', 'status', 'finished', 'available',
      'feasible', 'config', 'run_seed', 'final', 'cutoff', 'reference', 'bound_LB1', 'gap_reference_percent',
      'job_completion_times', 'optimality_certified', 'wall_seconds', 'last_generation', 'termination_reason',
    ].filter((key) => run[key] !== undefined).map((key) => [key, run[key]]));
    return [{
      source: 'solution_history', title: 'Corrida seleccionada y verificada',
      content: JSON.stringify(metrics), score: 1, reference: `corrida ${handle}`,
    }];
  }

  async saveSolution(): Promise<void> {
    // El servidor MCP registra cada corrida al terminar: no hay nada que guardar desde el gateway.
  }

  getHealth() {
    const active = this.status === 'active';
    return {
      enabled: active,
      status: this.status,
      message: active
        ? 'RAG activo: base de conocimiento e historial de corridas del servidor MCP de KM-GA.'
        : 'RAG no disponible: requiere la conexión con el servidor MCP de KM-GA.',
    };
  }
}
