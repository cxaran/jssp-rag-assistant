export interface JsspOperation {
  /** Orden secuencial de la operación dentro del trabajo (1..k) */
  step: number;
  /** Identificador de la máquina tal como aparece en la instancia */
  machine: number;
  /** Tiempo de procesamiento (entero >= 0) */
  duration: number;
}

export interface JsspJob {
  /** Identificador 1-based del trabajo (número de fila de trabajo: 1..n) */
  id: number;
  /** Índice 0-based (0..n-1) */
  index: number;
  /** Etiqueta legible (ej. "Trabajo 1") */
  label: string;
  /** Secuencia de operaciones máquina-tiempo */
  operations: JsspOperation[];
  /** Suma de tiempos de procesamiento de este trabajo */
  totalDuration: number;
}

export interface JsspMetrics {
  totalOperations: number;
  totalProcessingTime: number;
  minJobDuration: number;
  maxJobDuration: number;
  maxMachineLoad: number;
  /** Cota inferior trivial de Cmax = max(maxJobDuration, maxMachineLoad) */
  trivialLowerBound: number;
  machineLoads: Record<number, number>;
}

export interface JsspInstance {
  /** Nombre de archivo o identificador de la instancia */
  name: string;
  /** Número de trabajos (n) */
  numJobs: number;
  /** Número de máquinas (m) */
  numMachines: number;
  /** Si los IDs de máquina comienzan en 0 o en 1 */
  machineIndexBase: 0 | 1;
  /** Lista de trabajos en orden de fila */
  jobs: JsspJob[];
  /** Métricas deterministas calculadas localmente */
  metrics: JsspMetrics;
  /** Texto canónico normalizado (n m + filas) para prompts y caché */
  rawCanonical: string;
}

export interface JsspParseResult {
  ok: boolean;
  instance?: JsspInstance;
  errors: string[];
  warnings: string[];
}

/**
 * Parámetros del algoritmo KM-GA descritos para el futuro servidor MCP de Jordan.
 */
export interface KmGaParams {
  stopCriterion?: {
    type: 'generations' | 'time_seconds' | 'stagnation';
    value: number;
  };
  /** Porcentaje de población inicial generada con K-Means (0..100) frente a aleatoria */
  kmeansInitRatio?: number;
  populationSize?: number;
  mutationRate?: number;
  crossoverRate?: number;
  selectionStrategy?: string;
  replacementStrategy?: string;
  seed?: number;
}

/**
 * Preferencias del operador (ej. "Que el trabajo 2 termine primero").
 */
export interface OperatorPreference {
  id: string;
  description: string;
  priorityJobId?: number;
  priority: 'high' | 'medium' | 'low';
}

export interface KmGaSolutionSummary {
  solutionId: string;
  cmax: number;
  jobCompletionTimes: Record<number, number>;
  paramsUsed?: KmGaParams;
  feasible?: boolean;
  metadata?: Record<string, unknown>;
}

export type McpTransportType = 'none' | 'http' | 'sse' | 'stdio';

export interface McpConnectionConfig {
  transport: McpTransportType;
  serverUrl?: string;
  command?: string;
  args?: string[];
}

export interface McpToolInfo {
  name: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
}

export interface McpStatusResponse {
  connected: boolean;
  transport: McpTransportType;
  target: string | null;
  tools: McpToolInfo[];
  lastError: string | null;
}

export interface RagRetrievedSnippet {
  source: 'instance_catalog' | 'solution_history' | 'preferences' | 'parameters';
  title: string;
  content: string;
  score: number;
}

export interface RagContextBundle {
  enabled: boolean;
  status: 'stub_round_1' | 'active';
  snippets: RagRetrievedSnippet[];
}

export interface ChatContextPayload {
  instance?: JsspInstance | null;
  preferences?: OperatorPreference[];
  kmGaParams?: KmGaParams | null;
  model?: string;
}
