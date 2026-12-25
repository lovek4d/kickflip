// [A heavy command ends with the process that runs it](../docs/adr/2026-12-24-1745-a-heavy-command-ends-with-the-process-that-runs-it.md)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { startKept } from './kept.mjs';
import { pidAlive } from '../shared/process-tree.mjs';
import { tempDir } from '../shared/temp-dir.mjs';
import { ended, shWrites, written } from '../shared/test-helpers.mjs';

const unread = (why) => assert.fail(why);
const dir = tempDir('kept-');
const kept = (script, more = {}) => startKept(['/bin/sh', '-c', script], { cwd: dir, env: process.env, stdio: ['ignore', 'pipe', 'inherit'], unread, ...more });
const pidsIn = async (name) => (await written(path.join(dir, name))).trim().split(' ').map(Number);

test('a command has its own output, environment and exit code or signal, and leaves no keeper', async () => {
  const run = kept('echo "$WORD"; exit 3', { env: { ...process.env, WORD: 'hello' } });
  const [[out], result] = await Promise.all([once(run.child.stdout, 'data'), run.ended]);
  assert.equal(String(out), 'hello\n');
  assert.deepEqual(result, { code: 3, signal: null });
  assert.equal(pidAlive(run.child.pid), false);
  assert.equal(pidAlive(await run.started), false);
  assert.deepEqual(await kept('kill -KILL $$').ended, { code: null, signal: 'SIGKILL' });
});

test("a command that can't start says why, and has no pid", async () => {
  const run = startKept(['/no/such/command'], { cwd: dir, env: process.env, stdio: ['ignore', 'pipe', 'inherit'], unread });
  assert.equal(await run.started, null);
  await assert.rejects(run.ended, /ENOENT/);
});

test('a keeper whose pipe closes before its command is up, or as it starts, ends with nothing left', async () => {
  const keeper = () => spawn(process.execPath, [new URL('./keeper.mjs', import.meta.url).pathname], { stdio: ['ignore', 'ignore', 'inherit', 'pipe'], env: { ...process.env, NODE_OPTIONS: '' } });
  const pipeOf = (child) => /** @type {import('node:net').Socket} */ (child.stdio[3]);
  const untold = keeper();
  pipeOf(untold).destroy();
  await once(untold, 'exit');
  const told = keeper();
  // Its own exit waits for its command's, so it proves the command is gone.
  pipeOf(told).end(`${JSON.stringify({ argv: ['/bin/sleep', '600'], cwd: dir, env: {}, grace: 0 })}\n`);
  await once(told, 'exit');
});

test('the command never gets the pipe, so what it leaves behind holds nothing of its starter', async () => {
  const run = kept('if { true >&3; } 2>/dev/null; then echo open; else echo closed; fi');
  const [[out]] = await Promise.all([once(run.child.stdout, 'data'), run.ended]);
  assert.equal(String(out), 'closed\n');
});

test('a command whose keeper is killed is stopped by its starter', async () => {
  const run = kept(`sleep 600 & ${shWrites(path.join(dir, 'unkept'), '$$ $!')}; wait`);
  const pids = await pidsIn('unkept');
  process.kill(run.child.pid, 'SIGKILL');
  assert.deepEqual(await run.ended, { code: null, signal: 'SIGKILL' });
  await ended(pids);
});
