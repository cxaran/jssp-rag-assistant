import type {
  JsspInstance,
  KmGaSolutionSummary,
  OperatorPreference,
  RagContextBundle,
} from '@jssp/shared';

export interface RagService {
  readonly status: 'stub_round_1' | 'active';
  retrieveContext(input: {
    query: string;
    instance?: JsspInstance | null;
    preferences?: OperatorPreference[];
  }): Promise<RagContextBundle>;
  saveSolution(
    instanceName: string,
    solution: KmGaSolutionSummary,
  ): Promise<void>;
  getHealth(): { enabled: boolean; status: 'stub_round_1' | 'active'; message: string };
}

/**
 * Implementación Stub para la Primera Ronda.
 * Deja el contrato listo en el flujo del Gateway para conectar el módulo RAG
 * (catálogo de instancias, parámetros recomendados, preferencias e histórico de soluciones)
 * sin modificar el endpoint de chat ni el frontend.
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
    // Reservado para Ronda 2: persistir histórico de soluciones obtenidas por KM-GA
  }

  getHealth() {
    return {
      enabled: false,
      status: this.status,
      message:
        'RAG desactivado en Ronda 1 (interfaz conectada y lista para integrar recuperación de instancias e histórico de soluciones).',
    };
  }
}
