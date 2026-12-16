import test from 'node:test';
import assert from 'node:assert/strict';
import { parseJsspInstance } from '@jssp/shared';
import { laboratory } from '../src/lab/client';
import { parseComposerPalette } from '../src/lab/commands';
import {
  loadExperiments,
  matchingExperiment,
  readThread,
  removeThread,
  saveExperiments,
  saveThread,
} from '../src/lab/storage';

const handle = '1'.repeat(32),
  hash = 'b'.repeat(64);
const instance = parseJsspInstance('4 1\n0 5\n0 3\n0 7\n0 4', 'ft06.txt').instance!;
const api = laboratory('http://localhost:3001');
function page(machine_start: number, offset: number, overrides: object = {}) {
  return {
    run_handle: handle,
    logical_sha256: hash,
    available: true,
    feasible: true,
    status: 'OK',
    instance_shape: { operations: 3, machines: 51 },
    schedule: {
      machine_start,
      machine_limit: machine_start === 0 ? 50 : 1,
      total_machines: 51,
      total_operations: 3,
      next_operation_offset: machine_start === 0 && offset === 0 ? 1 : null,
      operations: [{ job_id: machine_start + 1, step: offset + 1, machine: machine_start, start: 0, end: 1 }],
    },
    ...overrides,
  };
}
test('El cliente obtiene todas las páginas de máquinas y operaciones', async (t) => {
  const seen: number[][] = [];
  t.mock.method(globalThis, 'fetch', async (_: string, opts: RequestInit) => {
    const { machine_start, operation_offset } = JSON.parse(String(opts.body)).args;
    seen.push([machine_start, operation_offset]);
    return Response.json(page(machine_start, operation_offset));
  });
  const result = await api.result(handle, hash);
  assert.deepEqual(seen, [
    [0, 0],
    [0, 1],
    [50, 0],
  ]);
  assert.equal(result.schedule.operations.length, 3);
  assert.equal(result.schedule.truncated, false);
});
test('La interfaz rechaza resultados de otro archivo y errores de MCP', async (t) => {
  const stub = t.mock.method(globalThis, 'fetch', async () =>
    Response.json(page(0, 0, { logical_sha256: 'otra' })),
  );
  await assert.rejects(api.result(handle, hash), /huella/);
  stub.mock.mockImplementation(async () =>
    Response.json({ isError: true, content: [{ text: 'se requiere población par' }] }),
  );
  await assert.rejects(api.start(instance, { n: 5 }), /población par/);
  stub.mock.mockImplementation(async () => Response.json({ error: 'Sin conexión' }, { status: 503 }));
  await assert.rejects(api.search(), /Sin conexión/);
});
test('Una página repetida no permite presentar un horario incompleto', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => Response.json(page(0, 0)));
  await assert.rejects(api.result(handle, hash), /página/);
});
test('Los comandos distinguen búsqueda, propuesta y texto libre', () => {
  assert.equal(parseComposerPalette('analiza FT06'), null);
  assert.deepEqual(
    parseComposerPalette('/com')?.matches.map(([key]) => key),
    ['/comparar'],
  );
  assert.equal(parseComposerPalette('/instancia FT06')?.query, 'ft06');
  assert.equal(parseComposerPalette('/EJECUTAR')?.matches.length, 1);
});
test('Las conversaciones locales se restauran sin cruzar archivos homónimos o perder preferencias', () => {
  const store = new Map<string, string>();
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key: string) => store.get(key),
      setItem: (key: string, value: string) => store.set(key, value),
      removeItem: (key: string) => store.delete(key),
    },
  });
  try {
    const exp = {
      id: 'x',
      instance,
      preferences: [{ id: 'p', description: 'Priorizar J2', priority: 'high' as const }],
      pendingRun: handle,
    };
    assert.ok(saveExperiments([exp]));
    assert.deepEqual(loadExperiments(), [exp]);
    assert.equal(matchingExperiment([exp], { ...instance, catalogPath: 'ft/ft06.txt' }), undefined);
    assert.equal(matchingExperiment([exp], { ...instance, rawCanonical: 'otra' }), undefined);
    saveThread('x', [{ id: '1', role: 'user', parts: [{ type: 'text', text: 'Consulta' }] }]);
    assert.equal(readThread('x').length, 1);
    assert.deepEqual(readThread('y'), []);
    removeThread('x');
    assert.equal(loadExperiments()[0].pendingRun, handle);
    assert.deepEqual(readThread('x'), []);
  } finally {
    if (original) Object.defineProperty(globalThis, 'localStorage', original);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  }
});
