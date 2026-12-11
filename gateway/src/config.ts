import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import type { McpConnectionConfig, McpTransportType } from '@jssp/shared';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Carga .env desde la raíz del repositorio si existe
const repoRoot = path.resolve(__dirname, '..', '..');
const rootEnvPath = path.join(repoRoot, '.env');
const bundledSamplesDir = path.join(repoRoot, 'samples');
const catalogSamplesDir = path.join(
  repoRoot,
  'data',
  'instances',
  'classical',
);
if (fs.existsSync(rootEnvPath)) {
  dotenv.config({ path: rootEnvPath });
} else {
  dotenv.config();
}

export interface GatewayConfig {
  port: number;
  host: string;
  defaultApiKey: string;
  defaultModel: string;
  samplesDir: string;
  staticDir?: string;
  initialMcpConfig: McpConnectionConfig;
}

export function loadGatewayConfig(
  overrides: Partial<GatewayConfig> = {},
): GatewayConfig {
  const transportRaw = (process.env.MCP_TRANSPORT ?? 'none').toLowerCase();
  const transport: McpTransportType =
    transportRaw === 'http' || transportRaw === 'sse' || transportRaw === 'stdio'
      ? transportRaw
      : 'none';

  const argsRaw = process.env.MCP_ARGS?.trim();
  const initialMcpConfig: McpConnectionConfig = overrides.initialMcpConfig ?? {
    transport,
    serverUrl: process.env.MCP_SERVER_URL?.trim() || undefined,
    command: process.env.MCP_COMMAND?.trim() || undefined,
    args: argsRaw ? argsRaw.split(/\s+/) : [],
  };

  return {
    port: overrides.port ?? Number(process.env.GATEWAY_PORT || 3001),
    host: overrides.host ?? (process.env.GATEWAY_HOST || '127.0.0.1'),
    defaultApiKey:
      overrides.defaultApiKey ??
      (process.env.GEMINI_API_KEY || process.env.GOOGLE_GENERATIVE_AI_API_KEY || ''),
    defaultModel: overrides.defaultModel ?? (process.env.GEMINI_MODEL || 'gemini-2.5-flash'),
    samplesDir:
      overrides.samplesDir ??
      (fs.existsSync(bundledSamplesDir) ? bundledSamplesDir : catalogSamplesDir),
    staticDir: overrides.staticDir,
    initialMcpConfig,
  };
}
