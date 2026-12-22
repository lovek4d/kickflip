// [Only the board's land pass starts a land](../docs/adr/2026-12-21-2345-only-the-boards-land-pass-starts-a-land.md)
// builder verified against a running board server: the command is a process of its own, the server hears of its write as
// it does on the owner's Mac, and the land it starts is the real `land run`, onto a scratch repo's main. The repo's own
// test script connects to the test as it runs, which holds it or lets it end, and it fails a tree that holds broken.txt.
import { home } from '../shared/scratch-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { execFile, execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { untilTestEnds } from '../shared/test-helpers.mjs';
import { startBoard } from '../shared/start-board.mjs';
import { startLand } from './land-pass.mjs';

process.env.KICKFLIP_HUB_PORT = '1';
delete process.env.KICKFLIP_ACTOR;

const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), 'bin', 'board.mjs');
const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' }).trim();
const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const pgidOf = (pid) => Number(execFileSync('ps', ['-o', 'pgid=', '-p', String(pid)], { encoding: 'utf8' }));

// The repo's test script, run by every land once: tests holds each run, testing settles with the first, and each run
// waits for release() when held.
async function gate(t, repo, held) {
  const tests = [];
  let open = !held;
  const server = net.createServer((socket) => {
    socket.on('error', () => {});
    tests.push(socket);
    if (open) socket.write('go');
    server.emit('test');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { for (const socket of tests) socket.destroy(); server.close(); });
  const script = path.join(home, 'gate.mjs');
  const { port } = /** @type {net.AddressInfo} */ (server.address());
  fs.writeFileSync(script, `import fs from 'node:fs';\nimport net from 'node:net';\nconst socket = net.connect(${port}, '127.0.0.1');\nsocket.on('data', () => process.exit(fs.existsSync('broken.txt') ? 1 : 0));\nsocket.on('close', () => process.exit(1));\n`);
  fs.mkdirSync(path.join(repo, '.kickflip'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.kickflip', 'test'), `#!/bin/sh\nexec '${process.execPath}' '${script}'\n`, { mode: 0o755 });
  return { tests, testing: once(server, 'test'), release: () => { open = true; for (const socket of tests) socket.write('go'); } };
}

// A board with card s/L1 built and handed back with one judgment call to verify, its branch one commit ahead of main,
// and its server running. lands holds the land processes the board started, launches the agents it launched, launched
// settling with the first. hold keeps the land's tests waiting until release(); broken makes them fail.
async function handedBack(t, { hold = false, broken = false } = {}) {
  for (const name of fs.readdirSync(home)) fs.rmSync(path.join(home, name), { recursive: true, force: true });
  const kickflip = path.join(home, '.claude', 'kickflip');
  const site = path.join(kickflip, 'sites', 'shop');
  const data = path.join(site, 'data');
  const repo = path.join(home, 'repo');
  const worktree = path.join(home, 'wt');
  fs.mkdirSync(path.join(data, 'agents'), { recursive: true });
  fs.mkdirSync(path.join(data, 'threads'), { recursive: true });
  const lands = [];
  // Runs after the gate has let go of its tests, so a test that failed while it held the land leaves none behind.
  const gated = await gate(t, repo, hold);
  t.after(() => Promise.all(lands.map((l) => l.ended)));
  git(repo, 'init', '--quiet', '-b', 'main');
  for (const [name, value] of [['user.name', 'Test'], ['user.email', 'test@example.com'], ['maintenance.auto', 'false']]) git(repo, 'config', name, value);
  git(repo, 'add', '-A');
  git(repo, 'commit', '--quiet', '-m', 'base');
  git(repo, 'worktree', 'add', '--quiet', '-b', 'L1', worktree);
  fs.writeFileSync(path.join(worktree, broken ? 'broken.txt' : 'built.txt'), 'built\n');
  git(worktree, 'add', '-A');
  git(worktree, 'commit', '--quiet', '-m', 'feat: built');

  fs.writeFileSync(path.join(site, 'board.json'), JSON.stringify({ title: 'Shop', items: 'data/items.json', slug: 's', auto_merge: true }));
  fs.writeFileSync(path.join(data, 'owner.json'), JSON.stringify({ topics: [], items: [] }));
  fs.writeFileSync(path.join(data, 'items.json'), JSON.stringify({ items: [{ id: 'L1', title: 'feat: built', lane: 'progress' }] }));
  const recordFile = path.join(data, 'agents', 'L1.json');
  fs.writeFileSync(recordFile, JSON.stringify({
    label: 'Builder', kind: 'claude', model: 'opus', started: '2026-12-21T01:00:00.000Z', done: '2026-12-21T02:00:00.000Z', handed_back: '2026-12-21T02:00:00.000Z', summary: 'Built it.',
    session: { id: 'sess-b', pid: 2 ** 22 + 1, at: '2026-12-21T01:00:01.000Z' }, calls: [{ at: '2026-12-21T01:30:00.000Z', text: 'Kept the name' }], worktree: { path: worktree, branch: 'L1', repo },
  }));

  const launches = [];
  let launching;
  const launched = new Promise((resolve) => { launching = resolve; });
  const launch = async ({ prompt, resume, log }) => {
    const child = spawn(process.execPath, ['-e', untilTestEnds()], { stdio: 'ignore' });
    t.after(() => child.kill('SIGKILL'));
    launches.push({ prompt, resume });
    fs.mkdirSync(path.dirname(log), { recursive: true });
    fs.appendFileSync(log, `${JSON.stringify({ type: 'system', subtype: 'init', session_id: 'sess-b' })}\n`);
    launching();
    return { pid: child.pid, sessionId: 'sess-b', log };
  };
  const landed = async (at, key) => {
    const land = await startLand(at, key);
    lands.push(land);
    return land;
  };
  const manifest = (port) => fs.writeFileSync(path.join(kickflip, 'manifest.json'), JSON.stringify({ sites: { shop: { dir: site, port, cmd: ['node', '/x/board/server.mjs'], branch: 'main', owner: { repo } } } }));
  manifest(1);
  const board = await startBoard(t, { site, launch, startLand: landed });
  manifest(Number(new URL(board.base).port));
  await board.settled();
  return {
    ...gated, board, repo, lands, launches, launched,
    item: () => read(path.join(data, 'items.json')).items[0],
    record: () => read(recordFile),
    thread: () => fs.readFileSync(path.join(data, 'threads', 's__L1.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)),
  };
}
const verify = () => new Promise((resolve) => {
  execFile(process.execPath, [CLI, '--site', 'shop', 'builder', 'verified', 's/L1'], (e, out, err) => resolve({ code: e?.code ?? 0, out, err }));
});
// Three more of each of the server's passes, once what it had under way finished.
async function passes(board) {
  for (let n = 0; n < 3; n++) {
    board.changed();
    board.minute();
    await board.settled();
  }
}

test('one builder verified ends at once, and gives one land process and no model session', async (t) => {
  const { board, repo, lands, launches, testing, tests, release, item } = await handedBack(t, { hold: true });
  const verified = await verify();
  assert.equal(verified.code, 0, verified.err);
  assert.match(verified.out, /ready to land; the board lands it next, and its outcome comes as its thread line: item thread s\/L1/);
  await testing;
  assert.equal(fs.existsSync(path.join(repo, 'built.txt')), false, 'the command ended before the land did');
  await passes(board);
  release();
  await lands[0].ended;
  await passes(board);
  assert.deepEqual([item().lane, fs.existsSync(path.join(repo, 'built.txt'))], ['done', true], 'its commit is on main');
  assert.deepEqual([lands.length, tests.length, launches], [1, 1, []]);
});

test('a builder verified while a pass is under way still gives one land', async (t) => {
  const { board, lands, launches, testing, tests, release, item } = await handedBack(t, { hold: true });
  // Passes run one after another before, beside and after the command's write.
  let verified;
  const verifying = verify().then((r) => { verified = r; });
  while (!verified) await passes(board);
  await verifying;
  assert.equal(verified.code, 0, verified.err);
  await testing;
  await passes(board);
  assert.equal((await verify()).code, 1, 'a second verify has nothing to verify');
  await passes(board);
  release();
  await lands[0].ended;
  assert.equal(item().lane, 'done');
  assert.deepEqual([lands.length, tests.length, launches], [1, 1, []]);
});

test('killing the command that verified, with every process under it, leaves the land running to its end', async (t) => {
  const { lands, testing, tests, release, item } = await handedBack(t, { hold: true });
  // The caller stays on after the command, as an agent's shell does, in a process group of its own.
  const caller = spawn('/bin/sh', ['-c', `"${process.execPath}" "${CLI}" --site shop builder verified s/L1; sleep 60`], { detached: true, stdio: 'ignore' });
  t.after(() => { try { process.kill(-caller.pid, 'SIGKILL'); } catch {} });
  await testing;
  const [land] = lands;
  const under = execFileSync('ps', ['-axo', 'pid=,ppid='], { encoding: 'utf8' }).trim().split('\n').map((l) => l.trim().split(/\s+/).map(Number));
  const tree = [caller.pid];
  for (const pid of tree) tree.push(...under.filter(([, ppid]) => ppid === pid).map(([child]) => child));
  assert.ok(!tree.includes(land.pid), 'the land is no process of the command');
  assert.notEqual(pgidOf(land.pid), caller.pid);
  const gone = once(caller, 'exit');
  for (const pid of tree) try { process.kill(pid, 'SIGKILL'); } catch {}
  await gone;
  assert.ok(alive(land.pid), 'the land runs on');
  release();
  assert.deepEqual(await land.ended, { code: 0, signal: null });
  assert.deepEqual([item().lane, tests.length], ['done', 1]);
});

test('a failed test resumes the builder once, and nothing lands', async (t) => {
  const { board, repo, lands, launches, launched, item, record, thread } = await handedBack(t, { broken: true });
  assert.equal((await verify()).code, 0, 'the verification stands whatever its land comes to');
  await launched;
  await lands[0].ended;
  await passes(board);
  assert.deepEqual([launches.map((l) => l.resume), lands.length], [['sess-b'], 1]);
  assert.match(launches[0].prompt, /failed/);
  assert.deepEqual([item().lane, item().land.state, record().done], ['progress', 'fixing', undefined]);
  assert.deepEqual(thread().filter((m) => m.line === 'builder-rerun').map((m) => /^Its land failed: tests failed in /.test(m.detail)), [true], 'the thread says what the land hit');
  assert.equal(fs.existsSync(path.join(repo, 'broken.txt')), false);
});
