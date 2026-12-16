import type { JsspInstance, KmGaParams, OperatorPreference, RagContextBundle } from '@jssp/shared';
import type { UIMessage } from 'ai';

export interface InstanceInfo {
  instance: string;
  logical_sha256: string;
  jobs: number;
  machines: number;
  origin: 'catalog' | 'instance_text';
  reference: { kind: string; value: number } | null;
}

export interface LabOperation {
  job_id: number;
  step: number;
  machine: number;
  start: number;
  end: number;
}

export interface RunStatus {
  run_handle: string;
  instance: string;
  logical_sha256: string;
  status: string;
  stage?: string;
  finished: boolean;
  error?: string | null;
  elapsed_seconds?: number;
  progress: { generation?: number; max_generation?: number; best_makespan?: number };
}

export interface LabResult extends RunStatus {
  available: boolean;
  feasible: boolean;
  lab_run_id: string;
  lab_version: string;
  config: Required<Pick<KmGaParams, 'n' | 'g' | 'seed' | 'mix' | 'variant' | 'backend'>> & KmGaParams;
  reference: InstanceInfo['reference'];
  final: { makespan: number; seconds: number; generation: number };
  gap_reference_percent: number | null;
  bound_LB1?: { value: number; certified: boolean } | null;
  instance_shape: { jobs: number; machines: number; operations: number; logical_sha256: string };
  history: { generation: number; best: number; seconds: number }[];
  improvements: { generation: number; best: number }[];
  last_generation: number;
  last_operations: LabOperation[];
  schedule: {
    operations: LabOperation[];
    total_operations: number;
    total_machines: number;
    machine_limit: number;
    machine_start: number;
    matched_operations: number;
    next_operation_offset: number | null;
    truncated: boolean;
    makespan: number;
  };
}

export interface RunRecord {
  run_handle: string;
  instance: string;
  logical_sha256: string;
  variant: string;
  origin: string;
  mix: string;
  n: number;
  g: number;
  seed: number;
  makespan: number | null;
  feasible: boolean;
  status: string;
  finished_at: string;
}

export interface ChatMetadata {
  steps?: ToolStep[];
  model?: string;
  inputTokens?: number;
  outputTokens?: number;
  cachedTokens?: number;
  ragContext?: RagContextBundle;
  run?: string;
}

export interface ToolStep {
  name: string;
  state: 'working' | 'error' | 'done';
  preview: string;
  params?: KmGaParams;
  handle?: string;
}

export type Message = UIMessage<ChatMetadata>;
export type ChartTab = 'gantt' | 'line' | 'compare';

export interface Experiment {
  id: string;
  instance: JsspInstance;
  hash?: string;
  preferences: OperatorPreference[];
  activeRun?: string;
  pendingRun?: string;
  params?: KmGaParams;
}
