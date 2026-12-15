import type {
  JsspInstance,
  KmGaSolutionSummary,
  OperatorPreference,
  RagContextBundle,
  RagRetrievedSnippet,
} from '@jssp/shared';
import type { McpClientManager } from '../mcp/mcpManager.js';

type RagStatus = RagContextBundle['status'];

export interface RagService {
  readonly status: RagStatus;
  retrieveContext(input: {
    query: string;
    instance?: JsspInstance | null;
    preferences?: OperatorPreference[];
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
  constructor(private readonly mcp: McpClientManager) {}

  get status(): RagStatus {
    return this.mcp.hasTool(KNOWLEDGE_TOOL) ? 'active' : 'unavailable';
  }

  async retrieveContext(input: {
    query: string;
    instance?: JsspInstance | null;
  }): Promise<RagContextBundle> {
    if (this.status !== 'active') {
      return { enabled: false, status: 'unavailable', snippets: [] };
    }
    const [knowledge, history] = await Promise.all([
      this.retrieveKnowledge(input.query),
      this.retrieveHistory(input.instance ?? null),
    ]);
    return { enabled: true, status: 'active', snippets: [...knowledge, ...history] };
  }

  private async retrieveKnowledge(query: string): Promise<RagRetrievedSnippet[]> {
    if (!query.trim()) return [];
    try {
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
    } catch {
      return [];
    }
  }

  private async retrieveHistory(instance: JsspInstance | null): Promise<RagRetrievedSnippet[]> {
    if (!instance || !this.mcp.hasTool(RUNS_TOOL)) return [];
    try {
      const found = await this.mcp.callToolJson<RunsResult>(RUNS_TOOL, {
        instance: catalogName(instance.name),
        order_by: 'makespan',
        limit: HISTORY_LIMIT,
      });
      return found.runs.map((run, index) => {
        const gap =
          run.gap_reference_percent !== null && run.reference_value !== null
            ? `, ${run.gap_reference_percent.toFixed(2)} % sobre la referencia ${run.reference_value}`
            : '';
        const seconds = run.seconds !== null ? ` en ${run.seconds.toFixed(2)} s` : '';
        return {
          source: 'solution_history',
          title: `Corrida registrada ${index + 1} de ${found.matched} para ${run.instance}`,
          content:
            `${run.variant}, mezcla ${run.mix}, n=${run.n}, g=${run.g}, semilla ${run.seed}: ` +
            `makespan ${run.makespan}${gap}${seconds}.`,
          score: 1,
          reference: `corrida ${run.run_handle}`,
        };
      });
    } catch {
      return [];
    }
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
