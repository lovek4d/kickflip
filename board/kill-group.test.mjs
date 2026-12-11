import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { killGroup } from './test-runs.mjs';

test('killing a process group that has already exited does not throw', async () => {
  const child = spawn('true', [], { detached: true });
  await new Promise((resolve) => child.once('close', resolve));
  assert.doesNotThrow(() => killGroup(child.pid));
});

test('killing a live process group ends it', async () => {
  const child = spawn('sleep', ['60'], { detached: true });
  const closed = new Promise((resolve) => child.once('close', (status, signal) => resolve(signal)));
  killGroup(child.pid);
  assert.equal(await closed, 'SIGKILL');
});

test('an error other than a gone group is thrown', () => {
  assert.throws(() => killGroup('x'), (e) => e.code !== 'ESRCH' && e.code !== 'EPERM');
});
