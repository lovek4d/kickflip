// [One way to stop everything a run started](../docs/adr/2026-12-24-1210-one-way-to-stop-everything-a-run-started.md)
import { home } from './hub-fixture.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { clock, copy, kill, listing, manager, manifest, prober, setManager, setScript, signal, signals, site, start, state, thread, tryManager, worktree, write } from './try-fixture.mjs';
import { pidAlive } from '../shared/process-tree.mjs';

// Script text that starts what Xcode's compiler is to a build: a process in a group of its own, which signals up its pid.
const compiler = (up) => {
  const code = `${signal(up, 'PID').replace('"PID\\n"', "process.pid + '\\n'")} setInterval(() => {}, 1000);`;
  return `require('node:child_process').spawn('perl', ['-e', 'setpgrp(0, 0); exec @ARGV', process.execPath, '-e', ${JSON.stringify(code)}], { stdio: 'ignore' });`;
};
const pidOf = async (up) => Number((await up.next()).text);
// Script text: the script stays until the test tells it to end by itself, with SIGUSR2.
const UNTIL_TOLD = "process.once('SIGUSR2', () => process.exit()); setInterval(() => {}, 1000);";

test('a run’s process group is recorded in try.json while it runs and forgotten once it ends', async () => {
  const { answers, asked } = prober(() => false);
  setManager(tryManager({ now: () => clock, answers, log() {} }));
  setScript(`console.log('port ' + 1); setInterval(() => {}, 1000);`);
  await start();
  await asked(1);
  assert.deepEqual(state().groups[0], { pgid: state().groups[0].pgid, key: 'w/A1', worktree: copy(), port: 1 });
  await manager.stop();
  assert.equal(state().groups, undefined);
});

test('Kill, a hub stop and a script that ends by itself each leave no compiler of the build running', async () => {
  const up = await signals();
  setScript(`${compiler(up)} setInterval(() => {}, 1000);`);
  await start();
  const killed = await pidOf(up);
  await kill();
  assert.equal(pidAlive(killed), false, 'after Kill');

  setScript(`${UNTIL_TOLD} ${compiler(up)}`);
  await start();
  const left = await pidOf(up);
  process.kill(state().groups[0].pgid, 'SIGUSR2');
  await manager.settled();
  assert.equal(pidAlive(left), false, 'after its script ended');
  assert.equal(state().cards['w/A1'].state, 'ready');

  setScript(`${compiler(up)} setInterval(() => {}, 1000);`);
  await start();
  const stopped = await pidOf(up);
  await manager.stop();
  assert.equal(pidAlive(stopped), false, 'after the hub stopped');
});

test('a Kill that can’t read the process table still ends the build’s own group, and logs it', async (t) => {
  const logs = [];
  setManager(tryManager({ now: () => clock, log: (line) => logs.push(line), ps: async () => null }));
  const up = await signals();
  setScript(`${compiler(up)} setInterval(() => {}, 1000);`);
  await start();
  const compiling = await pidOf(up);
  t.after(() => { try { process.kill(compiling, 'SIGKILL'); } catch {} });
  const { pgid } = state().groups[0];
  await kill();
  assert.deepEqual([pidAlive(pgid), pidAlive(compiling)], [false, true]);
  assert.ok(logs.includes("build /orch w/A1: the process table couldn't be read, so only its own process group was stopped"));
});

test('a hub that died hard stops what a recorded build left at startup, its script gone or not, and leaves one outside the worktree', async (t) => {
  const logs = [];
  const up = await signals();
  const stay = 'setInterval(() => {}, 1000)';
  const run = (code, cwd) => spawn(process.execPath, ['-e', code], { cwd, detached: true, stdio: 'ignore' });
  const [leftover, stranger] = [run(stay, worktree), run(stay, home)];
  // Its script has ended, so its group is gone, and only its compiler is left.
  const over = run(`${UNTIL_TOLD} ${compiler(up)}`, worktree);
  const compiling = await pidOf(up);
  over.kill('SIGUSR2');
  await once(over, 'exit');
  t.after(() => { for (const pid of [leftover.pid, stranger.pid, compiling]) try { process.kill(pid, 'SIGKILL'); } catch {} });
  setManager(tryManager({ now: () => clock, log: (line) => logs.push(line),
    run: listing([{ pid: leftover.pid, cwd: worktree }, { pid: stranger.pid, cwd: home }, { pid: compiling, cwd: worktree }]) }));
  write(path.join(site, 'data/try.json'), { kind: 'app', cards: { 'w/A1': { state: 'running' } }, main: null, groups: [
    { pgid: leftover.pid, key: 'w/A1', worktree }, { pgid: stranger.pid, key: 'w/A2', worktree }, { pgid: over.pid, key: 'w/A2', worktree }, { pgid: 2 ** 22 - 1, key: 'w/A3', worktree }] });
  await manager.initialize(manifest);
  assert.deepEqual([leftover.pid, stranger.pid, compiling].map(pidAlive), [false, true, false]);
  assert.deepEqual(logs.filter((line) => line.startsWith('stopped leftover')), [`stopped leftover try /orch w/A1 (pgid ${leftover.pid})`, `stopped leftover try /orch w/A2 (pgid ${over.pid})`]);
  assert.equal(state().groups, undefined);
});

test('a stopped leftover whose port still answers posts a red fault on its card', async (t) => {
  const leftover = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { cwd: worktree, detached: true, stdio: 'ignore' });
  t.after(() => { try { process.kill(-leftover.pid, 'SIGKILL'); } catch {} });
  setManager(tryManager({ now: () => clock, log() {}, lingers: async () => true, run: listing([{ pid: leftover.pid, cwd: worktree }]) }));
  write(path.join(site, 'data/try.json'), { kind: 'app', cards: {}, main: null, groups: [{ pgid: leftover.pid, key: 'w/A1', worktree, port: 4321 }] });
  await manager.initialize(manifest);
  assert.deepEqual(thread().map((m) => [m.line, m.text]), [['port-left', 'Port 4321 still answers after its build was stopped']]);
  assert.notEqual(state().cards['w/A1']?.state, 'failed', 'a port left answering is no failed build');
});
