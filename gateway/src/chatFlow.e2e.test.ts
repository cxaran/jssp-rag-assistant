/**
 * Prueba de extremo a extremo del chat: gateway real, servidor MCP real y corrida real
 * de KM-GA. Solo el modelo de lenguaje es simulado, para no depender de una clave ni de
 * un proveedor: el modelo simulado decide cada paso a partir de los resultados reales
 * de las herramientas, como lo haría el modelo de verdad.
 *
 * Requiere Python 3.11 con el laboratorio configurado (ver mcp_server/README.md), por
 * lo que solo se ejecuta con KMGA_E2E=1:
 *
 *   $env:KMGA_E2E = '1'; npm test
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { simulateReadableStream } from 'ai';
import { MockLanguageModelV3 } from 'ai/test';
import { startGatewayServer } from './server.js';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const enabled = process.env.KMGA_E2E === '1';

type Prompt = Array<{ role: string; content: unknown }>;

function toolPayloads(prompt: Prompt): Record<string, Record<string, unknown>> {
  const found: Record<string, Record<string, unknown>> = {};
  for (const message of prompt) {
    if (message.role !== 'tool' || !Array.isArray(message.content)) continue;
    for (const part of message.content as Array<Record<string, any>>) {
      if (part.type !== 'tool-result') continue;
      const text = part.output?.value?.content?.[0]?.text;
      found[part.toolName] = typeof text === 'string' ? JSON.parse(text) : part.output?.value;
    }
  }
  return found;
}

function lastUserText(prompt: Prompt): string {
  const user = [...prompt].reverse().find((message) => message.role === 'user');
  const parts = Array.isArray(user?.content) ? (user.content as Array<Record<string, any>>) : [];
  return parts.map((part) => part.text ?? '').join(' ');
}

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};

function respond(chunks: Array<Record<string, unknown>>, reason: 'stop' | 'tool-calls') {
  return {
    stream: simulateReadableStream({
      chunks: [
        { type: 'stream-start', warnings: [] },
        ...chunks,
        { type: 'finish', finishReason: { unified: reason, raw: undefined }, usage },
      ],
    }),
  } as never;
}

const callTool = (toolName: string, input: Record<string, unknown>) =>
  respond(
    [{ type: 'tool-call', toolCallId: `call-${toolName}`, toolName, input: JSON.stringify(input) }],
    'tool-calls',
  );

const say = (text: string) =>
  respond(
    [
      { type: 'text-start', id: 't' },
      { type: 'text-delta', id: 't', delta: text },
      { type: 'text-end', id: 't' },
    ],
    'stop',
  );

async function chat(url: string, body: unknown) {
  const response = await fetch(`${url}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  assert.equal(response.status, 200);
  const events = (await response.text())
    .split('\n')
    .filter((line) => line.startsWith('data: {'))
    .map((line) => JSON.parse(line.slice(6)) as Record<string, any>);
  return {
    text: events.filter((event) => event.type === 'text-delta').map((event) => event.delta).join(''),
    tools: events.filter((event) => event.type === 'tool-input-available').map((event) => event.toolName),
    errors: events.filter((event) => event.type === 'error' || event.type === 'tool-output-error'),
  };
}

test('Chat completo: el modelo lanza la corrida por MCP, espera, lee el resultado y el RAG lo recupera', { skip: !enabled }, async () => {
  const runsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kmga-e2e-'));
  const python = (process.env.KMGA_PYTHON ?? (process.platform === 'win32' ? 'py -3.11' : 'python3')).split(' ');
  const systemPrompts: string[] = [];

  const model = new MockLanguageModelV3({
    doStream: async (options) => {
      const prompt = options.prompt as Prompt;
      systemPrompts.push(String(prompt[0]?.content ?? ''));
      if (lastUserText(prompt).includes('registradas')) {
        return say('Consulta respondida con el contexto recuperado.');
      }
      const results = toolPayloads(prompt);
      const started = results.kmga_start_run;
      if (!started) {
        return callTool('kmga_start_run', {
          instance: 'ft06', variant: 'AGS-OPU-KM', mix: 'D', n: 20, g: 30, seed: 5,
        });
      }
      if (!results.kmga_get_run_status) {
        return callTool('kmga_get_run_status', { run_handle: started.run_handle, wait_seconds: 45 });
      }
      const result = results.kmga_get_run_result as { final?: { makespan: number } } | undefined;
      if (!result) {
        return callTool('kmga_get_run_result', { run_handle: started.run_handle });
      }
      return say(`La corrida ${started.run_handle} terminó con makespan ${result.final?.makespan}.`);
    },
  });

  const started = await startGatewayServer(
    {
      port: 0,
      host: '127.0.0.1',
      defaultApiKey: 'clave-de-prueba',
      initialMcpConfig: {
        transport: 'stdio',
        command: python[0],
        args: [...python.slice(1), path.join(repoRoot, 'mcp_server', 'run_server.py'), '--runs-dir', runsDir],
      },
    },
    { createModel: () => model },
  );

  try {
    const health = (await (await fetch(`${started.url}/api/health`)).json()) as {
      mcp: { connected: boolean; lastError: string | null };
      rag: { status: string };
    };
    assert.equal(health.mcp.connected, true, health.mcp.lastError ?? '');
    assert.equal(health.rag.status, 'active');

    const rawText = fs.readFileSync(
      path.join(repoRoot, 'data', 'instances', 'classical', 'ft', 'ft06.txt'), 'utf8');
    const parsed = (await (
      await fetch(`${started.url}/api/instances/parse`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'ft06.txt', rawText }),
      })
    ).json()) as { instance: unknown };

    // 1. Resolver: iniciar, esperar y leer el resultado en un solo mensaje del usuario.
    const solved = await chat(started.url, {
      instance: parsed.instance,
      messages: [{
        id: 'm1', role: 'user',
        parts: [{ type: 'text', text: 'Resuelve ft06 con la mezcla D y dime el makespan.' }],
      }],
    });
    assert.deepEqual(solved.errors, []);
    assert.deepEqual(solved.tools, ['kmga_start_run', 'kmga_get_run_status', 'kmga_get_run_result']);
    const match = /La corrida ([0-9a-f]{32}) terminó con makespan (\d+)\./.exec(solved.text);
    assert.ok(match, solved.text);
    const [, handle, makespan] = match;
    assert.ok(Number(makespan) >= 55, 'el óptimo de ft06 es 55');

    // RAG de entrada: la pregunta trajo la sección pertinente de la base de conocimiento.
    assert.match(systemPrompts[0], /\[data\/knowledge\/parametros-kmga\.md § Mezcla de la población inicial\]/);
    // Antes de la corrida no había historial que recuperar.
    assert.doesNotMatch(systemPrompts[0], /\[corrida [0-9a-f]{32}\]/);

    // 2. RAG de salida: en la siguiente consulta, la corrida recién registrada llega como evidencia.
    const calls = systemPrompts.length;
    const asked = await chat(started.url, {
      instance: parsed.instance,
      messages: [{
        id: 'm2', role: 'user', parts: [{ type: 'text', text: '¿Qué corridas hay registradas?' }],
      }],
    });
    assert.deepEqual(asked.errors, []);
    const context = systemPrompts[calls];
    assert.ok(context.includes(`[corrida ${handle}]`), 'la corrida no aparece en el contexto recuperado');
    assert.match(context, new RegExp(`AGS-OPU-KM, mezcla D, n=20, g=30, semilla 5: makespan ${makespan}, `));
  } finally {
    await started.close();
    fs.rmSync(runsDir, { recursive: true, force: true });
  }
});
