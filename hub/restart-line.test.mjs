// docs/adr/2026-12-24-0230-a-hub-restart-for-new-code-takes-its-turn-in-the-line.md
// The hub's restarter in the host's real line, with a real clone for its new code.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { tempDir } from '../shared/temp-dir.mjs';
import { holdingTurn, runningNow, waitingNow } from '../board/turn-line.mjs';
import { restartInLine } from './auto-restarts.mjs';
import { restarter } from './self-restart.mjs';

const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, encoding: 'utf8' });
const gate = () => /** @type {PromiseWithResolvers<void>} */ (Promise.withResolvers());

// A scratch HOME, a clone for the hub's code, and a restarter on it: restarted() resolves with its next restart's why.
async function setup(t) {
  const dir = tempDir('restart-line-');
  const old = process.env.HOME;
  process.env.HOME = dir;
  const root = path.join(dir, 'clone');
  fs.mkdirSync(root);
  const code = path.join(root, 'hub.mjs');
  fs.writeFileSync(code, 'a');
  git(root, 'init', '-q');
  git(root, 'add', '.');
  git(root, 'commit', '-qm', 'one');
  const calls = [];
  const restarted = gate();
  const hub = await restarter({ root, files: ['hub.mjs'], restart: (why) => { calls.push(why); restarted.resolve(); return null; }, ...restartInLine });
  t.after(async () => { await hub.close()(); process.env.HOME = old; });
  const commit = (text) => { fs.writeFileSync(code, text); git(root, 'commit', '-qam', text); return git(root, 'rev-parse', '--short=7', 'HEAD').trim(); };
  return { hub, commit, calls, restarted: restarted.promise };
}
// A run holding the turn, or beside it with now, until release().
async function held(card, ask) {
  const started = gate();
  const over = gate();
  const done = holdingTurn(card, async () => { started.resolve(); await over.promise; }, ask);
  await started.promise;
  return () => { over.resolve(); return done; };
}
const inLine = async () => (await waitingNow()).map((e) => e.kind);

test('new code waits in line behind the build holding the turn, as one entry, and restarts onto the newest, ahead of the build behind it', async (t) => {
  const { hub, commit, calls, restarted } = await setup(t);
  const release = await held('T-1', { kind: 'build', check: true });
  commit('b');
  await hub.check();
  const waits = gate();
  let ran = false;
  const behind = holdingTurn('T-2', async () => { ran = true; }, { kind: 'build', check: true, onWait: () => waits.resolve() });
  await waits.promise;
  assert.deepEqual(await inLine(),['restart', 'build']);
  const sha = commit('c');
  await hub.check();
  assert.deepEqual([await inLine(), calls], [['restart', 'build'], []]);
  await release();
  await restarted;
  assert.deepEqual([calls, ran], [[`new code at ${sha}`], false], 'the restart holds the turn until the hub ends');
  await hub.close()();
  await behind;
});

test('a build the hub runs beside the line holds the restart too', async (t) => {
  const { hub, commit, calls } = await setup(t);
  const releaseCommand = await held('T-1', { kind: 'command' });
  const releaseBuild = await held('T-2', { kind: 'build', now: true });
  commit('b');
  await hub.check();
  await releaseCommand();
  while ((await runningNow()).every((e) => e.kind !== 'restart')) await new Promise(setImmediate);
  await hub.check();
  assert.equal(calls.length, 0);
  await releaseBuild();
  await hub.check();
  assert.equal(calls.length, 1);
});

test('closing the hub takes a waiting restart out of the line', async (t) => {
  const { hub, commit, calls } = await setup(t);
  const release = await held('T-1', { kind: 'build', check: true });
  commit('b');
  await hub.check();
  while (!(await inLine()).length) await new Promise(setImmediate);
  await hub.close()();
  while ((await inLine()).length) await new Promise(setImmediate);
  await release();
  await hub.check();
  assert.deepEqual([calls, await runningNow()], [[], []]);
});

test('a hub that dies while its restart waits leaves nothing that blocks the line', async (t) => {
  await setup(t);
  const queue = path.join(process.env.HOME, '.claude', 'kickflip', 'landtest.queue');
  fs.mkdirSync(queue, { recursive: true });
  fs.writeFileSync(path.join(queue, `000000000000001-000000-${2 ** 22 + 1}`), JSON.stringify({ id: 'dead', card: 'Hub', kind: 'restart', queued: 1 }));
  assert.equal(await holdingTurn('T-1', async () => 'ran', { check: true }), 'ran');
});
