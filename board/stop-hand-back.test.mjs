// [A stop ends the card's hand-back too](../docs/adr/2026-12-22-1330-a-stop-ends-the-cards-hand-back-too.md)
// The orchestrator's stops, and the run's own commits and second calls, against a rebase run whose `builder done` is
// testing: each command is a process of its own, and the hand-back is no child of the run's agent, as one left behind by
// its session isn't.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { LANDER } from './lander.mjs';
import { handingBack } from './land-marker.mjs';
import { home, at, read, write, git, commit, ownTest, remoteBoard, launched, record, threadOf, boardWorktree as worktree, onOrch } from './board-fixture.mjs';

const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), 'bin', 'board.mjs');
const env = () => ({ ...process.env, HOME: home, KICKFLIP_HUB_PORT: '1', KICKFLIP_RENDER_CHECK: 'off' });
const board = (...args) => new Promise((resolve) => {
  execFile(process.execPath, [CLI, '--site', 'orch', ...args], { env: env() }, (e, out, err) => resolve({ code: e?.code ?? 0, out, err }));
});
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const kill = (pid) => { try { process.kill(-pid, 'SIGKILL'); } catch {} };

// `builder done` on w/A1 in the detached lander the CLI and a tool call run it in (lander.mjs), with nothing following
// it. → {done: its process, ended: its exit, said(): its output so far}
function handBack(t) {
  const done = spawn(process.execPath, [CLI, '--site', 'orch', 'builder', 'done', 'w/A1', '--text', 'Rebased.'], { env:{ ...env(), [LANDER]: '1' }, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let said = '';
  for (const stream of [done.stdout, done.stderr]) stream.setEncoding('utf8').on('data', (d) => { said += d; });
  const ended = once(done, 'exit');
  t.after(() => kill(done.pid));
  return { done, ended, said: () => said };
}

// A board with a rebase run on w/A1 whose `builder done` is in its tests, which wait for release(); call records a
// judgment call of the run's before it. → {origin, agent, done: the hand-back's process, ended: its exit, said, suite:
// the pid of what the test runs, runs(): how often it has started}
/** @param {any} t @param {{call?: string}} [options] */
async function handingBackRebase(t, { call } = {}) {
  const origin = remoteBoard((dir) => ({ remote: dir }), { nodeTests: true });
  launched('orch', 'w/A1');
  const start = await onOrch('builder', 'start', 'w/A1', '--kind', 'build', '--label', 'Rebase');
  assert.equal(start.code, 0, start.err);
  // The change's own test connects here with the pid of what it runs, and runs until it is written to.
  let suiteSocket;
  let runs = 0;
  const server = net.createServer((socket) => { runs += 1; suiteSocket = socket.on('error', () => {}); });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const release = () => suiteSocket?.write('go');
  const script = path.join(home, 'gate.mjs');
  const { port } = /** @type {net.AddressInfo} */ (server.address());
  fs.writeFileSync(script, `import net from 'node:net';\nconst socket = net.connect(${port}, '127.0.0.1', () => socket.write(String(process.pid)));\nsocket.on('data', () => process.exit(0));\nsocket.on('close', () => process.exit(1));\n`);
  ownTest(worktree(), `exec '${process.execPath}' '${script}'`);
  commit(worktree(), 'work.txt', 'built\n', 'feat: work\n\nRefs: A1');
  const agent = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { detached: true, stdio: 'ignore' });
  const recordFile = at('waves', 'w', 'agents', 'A1.json');
  write(recordFile, { ...read(recordFile), session: { id: 's1', pid: agent.pid, at: new Date().toISOString() } });
  if (call) assert.equal((await onOrch('builder', 'call', 'w/A1', call)).code, 0);
  const first = handBack(t);
  t.after(() => { release(); kill(agent.pid); server.close(); });
  const testing = once(server, 'connection').then(([socket]) => once(socket, 'data'));
  const [pid] = await Promise.race([testing, first.ended.then(() => assert.fail(`builder done ended before its tests:\n${first.said()}`))]);
  return { origin, agent, ...first, suite: Number(pid), release, runs: () => runs };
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

test("agent stop on a rebase run whose builder done is testing stops that too, so nothing is pushed, and its line says so", async (t) => {
  const b = await handingBackRebase(t);
  const r = await board('agent', 'stop', 'w/A1');
  assert.equal(r.code, 0, r.err);
  // A hand-back that is testing reads as landing, so the stop's words name a merge.
  const words = 'merge stopped by orchestrator, with its tests and push; a push already sent stays sent';
  assert.ok(r.out.startsWith(`A1: ${words}\n`), r.out);
  assert.match(r.out, new RegExp(`stopped ${b.done.pid} `));
  assert.equal(threadOf().at(-1).text, words);
  await stopped(b);
});

test("agent stop stops a rebase run's hand-back that outlived its session", async (t) => {
  const b = await handingBackRebase(t);
  const gone = once(b.agent, 'exit');
  kill(b.agent.pid);
  await gone;
  const r = await board('agent', 'stop', 'w/A1');
  assert.equal(r.code, 0, r.err);
  await stopped(b);
});

test('a second builder done while the first still tests is refused, naming it, and the tests run once', async (t) => {
  const b = await handingBackRebase(t);
  const second = handBack(t);
  // One that isn't refused says it waits in the host's line, behind the first, which can't end until the release.
  const code = await Promise.race([second.ended.then(([exit]) => exit), once(second.done.stdout, 'data').then(() => 'waits')]);
  assert.equal(code, 1, second.said());
  assert.match(second.said(), new RegExp(`builder done is already running \\(pid ${b.done.pid}, since \\d{4}-[\\d-]+T[\\d:.]+Z\\) and hands back by itself`));
  b.release();
  assert.deepEqual([(await b.ended)[0], b.runs(), pushed(b.origin)], [0, 1, true], b.said());
});

for (const [how, call] of [['pushes', undefined], ['hands back', 'Kept the old name']]) {
  test(`a commit made while the tests run is never one builder done ${how}: it says the branch moved on, its record open`, async (t) => {
    const b = await handingBackRebase(t, { call });
    commit(worktree(), 'more.txt', 'more\n', 'fix: more\n\nRefs: A1');
    b.release();
    assert.equal((await b.ended)[0], 1, b.said());
    assert.match(b.said(), /got a new commit after its tests began, so nothing was pushed or handed back; run builder done again/);
    assert.deepEqual([pushed(b.origin), record().done, record().handed_back], [false, undefined, undefined]);
  });
}

test("a hand-back's mark left behind refuses none, though another process has its pid by now", async (t) => {
  // This process marks in the scratch HOME, as the commands' processes do.
  const old = process.env.HOME;
  process.env.HOME = home;
  t.after(() => { process.env.HOME = old; });
  const mark = at('kickflip', 'handing', 'T-9', String(process.ppid));
  write(mark, JSON.stringify({ hold: 'gone' }));
  assert.equal(await handingBack('T-9', async () => 'ran'), 'ran');
  assert.equal(fs.existsSync(mark), false);
});

test("item stall stops the rebase run's hand-back with its run", async (t) => {
  const b = await handingBackRebase(t);
  const r = await board('item', 'stall', 'w/A1', '--reason', 'Its rebase keeps conflicting');
  assert.equal(r.code, 0, r.err);
  await stopped(b);
});
