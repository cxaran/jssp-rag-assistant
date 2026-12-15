import type {
  JsspInstance,
  McpConnectionConfig,
  McpStatusResponse,
} from '@jssp/shared';

export interface GatewayHealth {
  ok: boolean;
  service: string;
  stateless: boolean;
  hasDefaultApiKey: boolean;
  defaultModel: string;
  availableModels: Array<{ id: string; label: string }>;
  mcp: McpStatusResponse;
  rag: {
    enabled: boolean;
    status: 'stub_round_1' | 'active' | 'unavailable';
    message: string;
  };
}

export interface SampleInstanceItem {
  filename: string;
  numJobs: number;
  numMachines: number;
  trivialLowerBound: number;
  rawText: string;
  instance: JsspInstance;
}

export async function fetchHealth(baseUrl: string): Promise<GatewayHealth> {
  const res = await fetch(`${baseUrl}/api/health`);
  if (!res.ok) {
    throw new Error(`Gateway respondió con estado ${res.status}`);
  }
  return (await res.json()) as GatewayHealth;
}

export async function fetchSamples(baseUrl: string): Promise<SampleInstanceItem[]> {
  const res = await fetch(`${baseUrl}/api/instances/samples`);
  if (!res.ok) return [];
  const data = (await res.json()) as { samples: SampleInstanceItem[] };
  return data.samples ?? [];
}

export async function connectMcp(
  baseUrl: string,
  config: McpConnectionConfig,
): Promise<McpStatusResponse> {
  const res = await fetch(`${baseUrl}/api/mcp/connect`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(config),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error || 'No se pudo conectar al servidor MCP');
  }
  return data as McpStatusResponse;
}

export async function disconnectMcp(baseUrl: string): Promise<McpStatusResponse> {
  const res = await fetch(`${baseUrl}/api/mcp/disconnect`, {
    method: 'POST',
  });
  return (await res.json()) as McpStatusResponse;
}
