// A built card on a board whose real server runs, for the tests of what the server's land pass does with it
// (one-land-owner.test.mjs, build-check.test.mjs): the board's commands are processes of their own, the server hears of
// their writes as it does on the owner's Mac, and what it starts is the real `land run`, on a scratch repo. The repo's one
// test connects to the test as it runs, which holds it or lets it end, and it fails a tree that holds broken.txt.
import { home } from '../shared/scratch-home.mjs';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { execFile, execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { untilTestEnds } from '../shared/test-helpers.mjs';
import { startBoard } from '../shared/start-board.mjs';
import { startLand } from './land-pass.mjs';
import { withStarts } from './started-fixture.mjs';

process.env.KICKFLIP_HUB_PORT = '1';
delete process.env.KICKFLIP_ACTOR;

export { home };
export const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), 'bin', 'board.mjs');
export const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' }).trim();
const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

// The repo's one test, a check that each land and hand-back runs once: tests holds each run, testing settles with the first,
// and each run waits for release() when held.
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
  const { port } = /** @type {net.AddressInfo} */ (server.address());
  fs.mkdirSync(path.join(repo, 'board'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'board', 'test-map.json'), JSON.stringify({ checks: ['gate.test.mjs'] }));
  fs.writeFileSync(path.join(repo, 'gate.test.mjs'), `import test from 'node:test';
import fs from 'node:fs';
import net from 'node:net';
test('gate', () => new Promise((resolve, reject) => {
  const socket = net.connect(${port}, '127.0.0.1');
  socket.on('data', () => { socket.destroy(); if (fs.existsSync('broken.txt')) reject(new Error('broken')); else resolve(); });
  socket.on('error', reject).on('close', () => reject(new Error('let go')));
}));
`);
  return { tests, testing: once(server, 'test'), nextTest: () => once(server, 'test'), release: () => { open = true; for (const socket of tests) socket.write('go'); } };
}

// A board with card s/L1 built, its branch one commit ahead of main, and its server running: handed back with one
// judgment call to verify, or, with open, still with its builder, the call recorded. lands holds the land processes the
// board started, launches the agents it launched, launched settling with the first. hold keeps the repo's tests waiting
// until release(); broken makes them fail.
/** @param {any} t @param {{hold?: boolean, broken?: boolean, open?: boolean}} [of] */
export async function servedBuild(t, { hold = false, broken = false, open = false } = {}) {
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
  fs.writeFileSync(path.join(data, 'items.json'), JSON.stringify({ items: withStarts([{ id: 'L1', title: 'feat: built', lane: 'progress' }]) }));
  const recordFile = path.join(data, 'agents', 'L1.json');
  fs.writeFileSync(recordFile, JSON.stringify({
    label: 'Builder', kind: 'claude', model: 'opus', started: '2026-12-21T01:00:00.000Z', ...(open ? {} : { done: '2026-12-21T02:00:00.000Z', handed_back: '2026-12-21T02:00:00.000Z', summary: 'Built it.' }),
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
    ...gated, board, site, repo, worktree, lands, launches, launched,
    item: () => read(path.join(data, 'items.json')).items[0],
    record: () => read(recordFile),
    thread: () => fs.readFileSync(path.join(data, 'threads', 's__L1.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)),
  };
}

// The board's command args on the shop board, in a process of its own. → {code, out, err}
export const command = (...args) => new Promise((resolve) => {
  execFile(process.execPath, [CLI, '--site', 'shop', ...args], (e, out, err) => resolve({ code: e?.code ?? 0, out, err }));
});

// Three more of each of the server's passes, once what it had under way finished.
export async function passes(board) {
  for (let n = 0; n < 3; n++) {
    board.changed();
    board.minute();
    await board.settled();
  }
}
