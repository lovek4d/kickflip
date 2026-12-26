// docs/adr/2026-11-12-1110-a-test-waits-on-state-and-fails-only-at-5x-its-budget.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { tempDir } from './temp-dir.mjs';
import { until, writeWhole, written } from './test-helpers.mjs';

test('until waits past its budget with a warning, and fails only at 5× the budget', async (t) => {
  const warn = t.mock.method(console, 'warn', () => {});
  let polls = 0;
  const slow = Date.now() + 120;
  await until(() => { polls++; return Date.now() >= slow; }, 'the slow state', 50);
  assert.ok(polls > 1);
  assert.equal(warn.mock.callCount(), 1);
  assert.match(warn.mock.calls[0].arguments[0], /^the slow state: took \d+ ms, past its 50 ms budget$/);
  await until(() => true, 'the quick state', 50);
  assert.equal(warn.mock.callCount(), 1, 'a wait inside its budget says nothing');
  const started = Date.now();
  await assert.rejects(until(() => false, 'the state that never comes', 50), { message: 'the state that never comes' });
  assert.ok(Date.now() - started >= 250);
});

test('a process that ends without its file fails the wait for it with what it said, and one that wrote it first passes', async () => {
  const file = path.join(tempDir('written-'), 'pids');
  const over = Promise.resolve({ code: 75, err: 'stopped: new words arrived' });
  await assert.rejects(written(file, over), { message: `${file} was never written, as its process ended with 75: stopped: new words arrived` });
  writeWhole(file, '12 34');
  assert.equal(await written(file, over), '12 34');
});
