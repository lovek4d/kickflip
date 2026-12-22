// [A stop ends the card's hand-back too](../docs/adr/2026-12-22-1330-a-stop-ends-the-cards-hand-back-too.md)
// The orchestrator's stops against a rebase run whose `builder done` is testing: each command is a process of its own,
// and the hand-back is no child of the run's agent, as one left behind by its session isn't.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { LANDER } from './lander.mjs';
import { home, at, read, write, git, commit, stubTests, remoteBoard, launched, record, threadOf, boardWorktree as worktree, onOrch } from './board-fixture.mjs';

const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), 'bin', 'board.mjs');
const env = () => ({ ...process.env, HOME: home, KICKFLIP_HUB_PORT: '1', KICKFLIP_RENDER_CHECK: 'off' });
const board = (...args) => new Promise((resolve) => {
  execFile(process.execPath, [CLI, '--site', 'orch', ...args], { env: env() }, (e, out, err) => resolve({ code: e?.code ?? 0, out, err }));
});
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const kill = (pid) => { try { process.kill(-pid, 'SIGKILL'); } catch {} };

// A board with a rebase run on w/A1 whose `builder done` is in its tests, which wait for release(). → {origin, agent,
// done: the hand-back's process, ended: its exit, suite: the test script's pid}
async function handingBackRebase(t) {
  const origin = remoteBoard((dir) => ({ remote: dir }));
  launched('orch', 'w/A1');
  const start = await onOrch('builder', 'start', 'w/A1', '--kind', 'build', '--label', 'Rebase');
  assert.equal(start.code, 0, start.err);
  // The test script connects here with its pid, and runs until it is written to.
  let suiteSocket;
  const server = net.createServer((socket) => { suiteSocket = socket.on('error', () => {}); });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const release = () => suiteSocket?.write('go');
  const script = path.join(home, 'gate.mjs');
  const { port } = /** @type {net.AddressInfo} */ (server.address());
  fs.writeFileSync(script, `import net from 'node:net';\nconst socket = net.connect(${port}, '127.0.0.1', () => socket.write(String(process.pid)));\nsocket.on('data', () => process.exit(0));\nsocket.on('close', () => process.exit(1));\n`);
  stubTests(worktree(), `exec '${process.execPath}' '${script}'`);
  commit(worktree(), 'work.txt', 'built\n', 'feat: work\n\nRefs: A1');
  const agent = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { detached: true, stdio: 'ignore' });
  const recordFile = at('waves', 'w', 'agents', 'A1.json');
  write(recordFile, { ...read(recordFile), session: { id: 's1', pid: agent.pid, at: new Date().toISOString() } });
  // The detached lander the CLI and a tool call run it in (lander.mjs), with nothing following it.
  const done = spawn(process.execPath, [CLI, '--site', 'orch', 'builder', 'done', 'w/A1', '--text', 'Rebased.'], { env: { ...env(), [LANDER]: '1' }, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let said = '';
  for (const stream of [done.stdout, done.stderr]) stream.setEncoding('utf8').on('data', (d) => { said += d; });
  const ended = once(done, 'exit');
  t.after(() => { release(); kill(done.pid); kill(agent.pid); server.close(); });
  const testing = once(server, 'connection').then(([socket]) => once(socket, 'data'));
  const [pid] = await Promise.race([testing, ended.then(() => assert.fail(`builder done ended before its tests:\n${said}`))]);
  return { origin, agent, done, ended, suite: Number(pid), release };
}
const pushed = (origin) => git(origin, 'branch', '--list', 'me/orch/a1') !== '';

// What a stop leaves: the hand-back and its tests gone, and nothing pushed once the tests would have passed.
async function stopped(b) {
  b.release();
  await b.ended;
  assert.equal(pushed(b.origin), false, 'the stopped run pushed nothing');
  assert.ok(!alive(b.suite), 'its tests are gone');
  assert.equal(record().done, undefined);
}

test("builder stop on a rebase run whose builder done is testing stops that too, so nothing is pushed, and its line says so", async (t) => {
  const b = await handingBackRebase(t);
  const r = await board('builder', 'stop', 'w/A1');
  assert.equal(r.code, 0, r.err);
  // A hand-back that is testing reads as landing, so the stop's words name a land.
  const words = 'land stopped by orchestrator, with its tests and push; a push already sent stays sent';
  assert.ok(r.out.startsWith(`A1: ${words}\n`), r.out);
  assert.match(r.out, new RegExp(`stopped ${b.done.pid} `));
  assert.equal(threadOf().at(-1).text, words);
  await stopped(b);
});

test("builder stop stops a rebase run's hand-back that outlived its session", async (t) => {
  const b = await handingBackRebase(t);
  const gone = once(b.agent, 'exit');
  kill(b.agent.pid);
  await gone;
  const r = await board('builder', 'stop', 'w/A1');
  assert.equal(r.code, 0, r.err);
  await stopped(b);
});

test("item stall stops the rebase run's hand-back with its run", async (t) => {
  const b = await handingBackRebase(t);
  const r = await board('item', 'stall', 'w/A1', '--reason', 'Its rebase keeps conflicting');
  assert.equal(r.code, 0, r.err);
  await stopped(b);
});
