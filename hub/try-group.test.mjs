import { home } from './hub-fixture.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { clock, listing, manager, manifest, prober, setManager, setScript, site, start, state, thread, tryManager, worktree, write } from './try-fixture.mjs';

test('a run’s process group is recorded in try.json while it runs and forgotten once it ends', async () => {
  const { answers, asked } = prober(() => false);
  setManager(tryManager({ now: () => clock, answers, log() {} }));
  setScript(`console.log('port ' + 1); setInterval(() => {}, 1000);`);
  await start();
  await asked(1);
  assert.deepEqual(state().groups[0], { pgid: state().groups[0].pgid, key: 'w/A1', worktree, port: 1 });
  await manager.stop();
  assert.equal(state().groups, undefined);
});

test('a hub that died hard stops a recorded group still running its script at startup, and leaves one outside the worktree', async (t) => {
  const logs = [];
  const leftover = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { cwd: worktree, detached: true, stdio: 'ignore' });
  const stranger = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { cwd: home, detached: true, stdio: 'ignore' });
  t.after(() => { for (const child of [leftover, stranger]) try { process.kill(-child.pid, 'SIGKILL'); } catch {} });
  const command = `${process.execPath} -e setInterval(() => {}, 1000)`;
  setManager(tryManager({ now: () => clock, log: (line) => logs.push(line), run: listing([
    { pid: leftover.pid, pgid: leftover.pid, command, cwd: worktree }, { pid: stranger.pid, pgid: stranger.pid, command, cwd: home }]) }));
  write(path.join(site, 'data/try.json'), { kind: 'app', cards: { 'w/A1': { state: 'running' } }, main: null, groups: [
    { pgid: leftover.pid, key: 'w/A1', worktree }, { pgid: stranger.pid, key: 'w/A2', worktree }, { pgid: 2 ** 22 - 1, key: 'w/A3', worktree }] });
  await manager.initialize(manifest);
  assert.throws(() => process.kill(-leftover.pid, 0));
  assert.doesNotThrow(() => process.kill(-stranger.pid, 0));
  assert.ok(logs.includes(`stopped leftover try /orch w/A1 (pgid ${leftover.pid})`));
  assert.equal(state().groups, undefined);
});

test('a stopped leftover whose port still answers posts a red fault on its card', async (t) => {
  const leftover = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { cwd: worktree, detached: true, stdio: 'ignore' });
  t.after(() => { try { process.kill(-leftover.pid, 'SIGKILL'); } catch {} });
  setManager(tryManager({ now: () => clock, log() {}, lingers: async () => true, run: listing([
    { pid: leftover.pid, pgid: leftover.pid, command: `${process.execPath} -e setInterval(() => {}, 1000)`, cwd: worktree }]) }));
  write(path.join(site, 'data/try.json'), { kind: 'app', cards: {}, main: null, groups: [{ pgid: leftover.pid, key: 'w/A1', worktree, port: 4321 }] });
  await manager.initialize(manifest);
  assert.deepEqual(thread().map((m) => [m.line, m.text]), [['port-left', 'Port 4321 still answers after its build was stopped']]);
  assert.notEqual(state().cards['w/A1']?.state, 'failed', 'a port left answering is no failed build');
});
