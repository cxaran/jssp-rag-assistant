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
    metadata: [...events].reverse().find((event) => event.messageMetadata)?.messageMetadata,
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
      if (lastUserText(prompt).includes('revisión')) {
        const names = (options.tools ?? []).map((tool) => tool.name);
        assert.ok(!names.includes('kmga_start_run') && !names.includes('kmga_cancel_run'));
        assert.ok(names.includes('prepare_kmga_config') && names.includes('kmga_get_run_result'));
        return say('La corrida se consulta en modo revisión.');
      }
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

    const lab = async (tool: string, args: Record<string, unknown>, instance?: unknown) => {
      const res = await fetch(`${started.url}/api/lab/${tool}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ args, instance }),
      });
      return { status: res.status, body: await res.json() as Record<string, any> };
    };
    const identity = await lab('kmga_describe_instance', {}, parsed.instance);
    assert.equal(identity.status, 200);
    assert.match(identity.body.logical_sha256, /^[a-f0-9]{64}$/);
    assert.equal(identity.body.origin, 'instance_text');
    const official = { ...(parsed.instance as object), catalogPath: 'ft/ft06.txt' };
    const catalog = await lab('kmga_describe_instance', {}, official);
    assert.equal(catalog.body.origin, 'catalog');
    assert.equal(catalog.body.logical_sha256, identity.body.logical_sha256);
    const history = await lab('kmga_search_runs', { logical_sha256: '0'.repeat(64) }, official);
    assert.ok(history.body.runs.some((r: Record<string, unknown>) => r.run_handle === handle));
    const actual = await lab('kmga_get_run_result', { run_handle: handle, include_schedule: true, max_operations: 2 });
    assert.equal(actual.body.final.makespan, Number(makespan));
    assert.equal(actual.body.directory, undefined);
    assert.equal(actual.body.schedule.next_operation_offset, 2);
    const error = await lab('kmga_get_run_result', { run_handle: '0'.repeat(32) });
    assert.ok(error.status >= 400 && typeof error.body.error === 'string');

    const reviewed = await chat(started.url, {
      instance: official, activeRunHandle: handle, reviewActions: true,
      messages: [{ role: 'user', content: 'Explícame la corrida en revisión' }],
    });
    assert.deepEqual(reviewed.errors, []);
    const active = reviewed.metadata.ragContext.snippets.find((s: { title: string }) => s.title.includes('seleccionada'));
    assert.equal(active.reference, `corrida ${handle}`);
    assert.equal(JSON.parse(active.content).final.makespan, Number(makespan));
    assert.equal(JSON.parse(active.content).logical_sha256, identity.body.logical_sha256);
    const different = { ...(parsed.instance as object), rawCanonical: '4 1\n0 1\n0 2\n0 3\n0 4' };
    assert.equal((await lab('kmga_describe_instance', {}, { ...different, catalogPath: 'ft/ft06.txt' })).status, 409);
    assert.equal((await lab('kmga_search_runs', {}, different)).body.matched, 0);
    const unverified = await chat(started.url, {
      instance: different, activeRunHandle: handle, reviewActions: true,
      messages: [{ role: 'user', content: 'Repite la revisión de la corrida anterior' }],
    });
    assert.ok(unverified.metadata.ragContext.warnings.length);
    assert.ok(!unverified.metadata.ragContext.snippets.some((s: { reference: string }) => s.reference.includes(handle)));
  } finally {
    await started.close();
    fs.rmSync(runsDir, { recursive: true, force: true });
  }
});

test('El botón local conecta el MCP integrado y conserva la conexión en un segundo clic', { skip: !enabled }, async () => {
  const runsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kmga-local-'));
  const previousDir = process.env.KMGA_RUNS_DIR;
  process.env.KMGA_RUNS_DIR = runsDir;
  const started = await startGatewayServer({ port: 0, host: '127.0.0.1', initialMcpConfig: { transport: 'none' } });
  try {
    const connect = async (origin: string) => fetch(`${started.url}/api/mcp/local`, {
      method: 'POST', headers: { Origin: origin },
    });
    assert.equal((await connect('http://example.invalid')).status, 403);
    for (const origin of [started.url, 'http://localhost:5173']) {
      const response = await connect(origin);
      assert.equal(response.status, 200);
      const status = await response.json() as { connected: boolean; tools: {name: string}[]; target: string };
      assert.ok(status.connected && status.tools.some((entry) => entry.name === 'kmga_describe_instance'));
      assert.equal(status.target, 'Proceso local');
    }
    assert.ok(fs.existsSync(path.join(runsDir, 'solutions.sqlite')));
  } finally {
    await started.close();
    if (previousDir === undefined) delete process.env.KMGA_RUNS_DIR;
    else process.env.KMGA_RUNS_DIR = previousDir;
    fs.rmSync(runsDir, { recursive: true, force: true });
  }
});
