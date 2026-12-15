import assert from 'node:assert/strict';
import test from 'node:test';
import { formatInstanceForPrompt, parseJsspInstance } from './jsspParser.js';

const FT06_RAW = `# Fisher-Thompson 6x6
6 6
2 1 0 3 1 6 3 7 5 3 4 6
1 8 2 5 4 10 5 10 0 10 3 4
2 5 3 4 5 8 0 9 1 1 4 7
1 5 0 5 2 5 3 3 4 8 5 9
2 9 1 3 4 5 5 4 0 3 3 1
1 3 3 3 5 9 0 10 4 4 2 1
`;

test('parseJsspInstance parses classic ft06 benchmark correctly', () => {
  const result = parseJsspInstance(FT06_RAW, 'ft06.txt');
  assert.equal(result.ok, true);
  assert.equal(result.errors.length, 0);
  assert.ok(result.instance);

  const inst = result.instance;
  assert.equal(inst.numJobs, 6);
  assert.equal(inst.numMachines, 6);
  assert.equal(inst.machineIndexBase, 0);
  assert.equal(inst.jobs.length, 6);
  assert.equal(inst.jobs[0].id, 1);
  assert.equal(inst.jobs[1].id, 2);
  assert.equal(inst.jobs[1].totalDuration, 47);
  assert.equal(inst.metrics.maxJobDuration, 47);
  assert.equal(inst.metrics.trivialLowerBound, 47);

  const promptText = formatInstanceForPrompt(inst);
  assert.match(promptText, /Instancia JSSP activa: ft06\.txt/);
  assert.match(promptText, /Trabajo 2 \[total=47\]/);
});

test('parseJsspInstance rejects malformed rows with odd token counts', () => {
  const bad = `2 2\n0 5 1\n1 3 0 4`;
  const result = parseJsspInstance(bad, 'bad.txt');
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((e) => e.includes('número par')));
});

test('parseJsspInstance rejects insufficient job rows', () => {
  const bad = `3 2\n0 5 1 4\n1 2 0 3`;
  const result = parseJsspInstance(bad, 'short.txt');
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((e) => e.includes('declara 3 trabajos')));
});
