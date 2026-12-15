import assert from 'node:assert/strict';
import test from 'node:test';
import { parseJsspInstance } from '@jssp/shared';
import { buildCacheFriendlySystemPrompt } from './llm/promptBuilder.js';
import { StubRagService } from './rag/ragService.js';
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
  const started = await startGatewayServer({ port: 0, host: '127.0.0.1' });
  try {
    const healthRes = await fetch(`${started.url}/api/health`);
    assert.equal(healthRes.status, 200);
    const health = (await healthRes.json()) as { ok: boolean; stateless: boolean; rag: { status: string } };
    assert.equal(health.ok, true);
    assert.equal(health.stateless, true);
    assert.equal(health.rag.status, 'stub_round_1');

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

test('StubRagService devuelve estructura limpia de Ronda 1', async () => {
  const rag = new StubRagService();
  const res = await rag.retrieveContext();
  assert.equal(res.enabled, false);
  assert.equal(res.status, 'stub_round_1');
  assert.deepEqual(res.snippets, []);
});
