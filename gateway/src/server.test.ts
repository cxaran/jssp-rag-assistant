import assert from 'node:assert/strict';
import test from 'node:test';
import { parseJsspInstance } from '@jssp/shared';
import { buildCacheFriendlySystemPrompt } from './llm/promptBuilder.js';
import { KmGaParamsSchema, validateKmGaParams } from './mcp/mcpContract.js';
import { McpClientManager } from './mcp/mcpManager.js';
import { McpRagService, StubRagService, catalogName } from './rag/ragService.js';
import { startGatewayServer } from './server.js';

test('buildCacheFriendlySystemPrompt mantiene prefijo estable con la instancia', () => {
  const parsed = parseJsspInstance(
    `2 2\n0 4 1 6\n1 3 0 5`,
    'mini.txt',
  );
  assert.ok(parsed.instance);

  const baseInput = {
    instance: parsed.instance,
    mcpStatus: {
      connected: false,
      transport: 'none' as const,
      target: null,
      tools: [],
      lastError: null,
    },
    ragContext: {
      enabled: false,
      status: 'stub_round_1' as const,
      snippets: [],
    },
  };

  const p1 = buildCacheFriendlySystemPrompt({
    ...baseInput,
    preferences: [{ id: '1', description: 'Priorizar trabajo 1', priority: 'high' }],
  });
  const p2 = buildCacheFriendlySystemPrompt({
    ...baseInput,
    preferences: [{ id: '2', description: 'Priorizar trabajo 2', priority: 'high' }],
  });

  const marker = '=== ESTADO OPERATIVO DEL TURNO ===';
  assert.equal(p1.split(marker)[0], p2.split(marker)[0]);
  assert.match(p1, /Instancia JSSP activa: mini\.txt/);
});

test('Gateway endpoints /api/health, /api/mcp/status y /api/instances funcionan sin estado', async () => {
  const started = await startGatewayServer({ port: 0, host: '127.0.0.1', initialMcpConfig: { transport: 'none' } });
  try {
    const healthRes = await fetch(`${started.url}/api/health`);
    assert.equal(healthRes.status, 200);
    const health = (await healthRes.json()) as { ok: boolean; stateless: boolean; rag: { status: string } };
    assert.equal(health.ok, true);
    assert.equal(health.stateless, true);
    // Sin servidor MCP no hay de dónde recuperar: el RAG lo declara en vez de aparentar que funciona.
    assert.equal(health.rag.status, 'unavailable');

    const mcpRes = await fetch(`${started.url}/api/mcp/status`);
    assert.equal(mcpRes.status, 200);
    const mcp = (await mcpRes.json()) as { connected: boolean };
    assert.equal(mcp.connected, false);

    const parseRes = await fetch(`${started.url}/api/instances/parse`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'test.txt', rawText: '2 2\n0 3 1 5\n1 2 0 4' }),
    });
    assert.equal(parseRes.status, 200);
    const parsed = (await parseRes.json()) as { ok: boolean; instance: { numJobs: number } };
    assert.equal(parsed.ok, true);
    assert.equal(parsed.instance.numJobs, 2);

    const samplesRes = await fetch(`${started.url}/api/instances/samples`);
    assert.equal(samplesRes.status, 200);
    const samples = (await samplesRes.json()) as { samples: Array<{ filename: string }> };
    assert.equal(samples.samples.length, 242);
    assert.ok(samples.samples.some(({ filename }) => filename === 'abz/abz5.txt'));
  } finally {
    await started.close();
  }
});

test('El contrato de parámetros usa el vocabulario del optimizador', () => {
  const ok = KmGaParamsSchema.safeParse({ variant: 'AGS-OPU-KM', mix: 'D', n: 100, g: 500, seed: 7 });
  assert.equal(ok.success, true);
  assert.deepEqual(validateKmGaParams({ variant: 'AGS-OPU-KM', mix: 'D', n: 100 }), []);

  // El esquema anterior aceptaba una población de 3; el optimizador exige par y mínimo 4.
  assert.equal(KmGaParamsSchema.safeParse({ n: 3 }).success, false);
  assert.match(validateKmGaParams({ n: 7 }).join(' '), /par/);
  assert.match(validateKmGaParams({ variant: 'AGS-OPU', mix: 'B' }).join(' '), /mezcla A/);
  assert.match(validateKmGaParams({ mutation_b1: 60, mutation_b2: 50 }).join(' '), /b1 < b2 < b3/);
  assert.match(validateKmGaParams({ n: 10, tournament_size: 11 }).join(' '), /tournament_size/);

  // Los nombres del contrato provisional ya no forman parte del esquema.
  const shape = Object.keys(KmGaParamsSchema.shape);
  for (const legacy of ['populationSize', 'mutationRate', 'crossoverRate', 'stopCriterion']) {
    assert.equal(shape.includes(legacy), false);
  }
});

test('El prompt cita la procedencia del contexto recuperado', () => {
  const prompt = buildCacheFriendlySystemPrompt({
    instance: null,
    mcpStatus: { connected: true, transport: 'stdio', target: 'py', tools: [], lastError: null },
    ragContext: {
      enabled: true,
      status: 'active',
      snippets: [
        {
          source: 'knowledge',
          title: 'Parámetros de KM-GA · Mezcla de la población inicial',
          content: 'D: 20 % con P1 y SPT…',
          score: 4.2,
          reference: 'data/knowledge/parametros-kmga.md § Mezcla de la población inicial',
        },
        {
          source: 'solution_history',
          title: 'Corrida registrada 1 de 2 para ft06',
          content: 'AGS-OPU-KM, mezcla D, n=100, g=500, semilla 1: makespan 65.',
          score: 1,
          reference: 'corrida ae88f9f2',
        },
      ],
    },
  });
  assert.match(prompt, /\[data\/knowledge\/parametros-kmga\.md § Mezcla de la población inicial\]/);
  assert.match(prompt, /\[corrida ae88f9f2\] Corrida registrada 1 de 2 para ft06: .*makespan 65/);
});

test('McpRagService no recupera nada sin conexión y no rompe el chat', async () => {
  const rag = new McpRagService(new McpClientManager());
  const res = await rag.retrieveContext({ query: '¿qué es la mezcla D?', instance: null });
  assert.equal(res.status, 'unavailable');
  assert.equal(res.enabled, false);
  assert.deepEqual(res.snippets, []);
  assert.ok(res.warnings?.length);
  assert.equal(rag.getHealth().enabled, false);
  assert.equal(catalogName('abz/abz5.txt'), 'abz5');
  assert.equal(catalogName('ft06.txt'), 'ft06');
  assert.equal(catalogName('ft06'), 'ft06');
});

test('StubRagService devuelve estructura limpia de Ronda 1', async () => {
  const rag = new StubRagService();
  const res = await rag.retrieveContext();
  assert.equal(res.enabled, false);
  assert.equal(res.status, 'stub_round_1');
  assert.deepEqual(res.snippets, []);
});
