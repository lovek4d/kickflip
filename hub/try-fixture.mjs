// Shared by hub/try.test.mjs and the hub/try-*.test.mjs files: a scratch home with stand-in tools, a board in a git repo with a
// card worktree, and a try manager over it, made fresh for each test.
import { home, bin } from './hub-fixture.mjs';
import { beforeEach, afterEach } from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { EventEmitter } from 'node:events';
import net from 'node:net';
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { until as waitUntil } from '../shared/test-helpers.mjs';

// The temp HOME hides the user's git identity, so the test repos' commits and merges get one here.
fs.writeFileSync(path.join(home, '.gitconfig'), '[user]\n\tname = Test\n\temail = test@example.com\n');
export const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
export const write = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value)); };
export const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
for (const name of ['claude', 'gh', 'codex', 'launchctl', 'systemctl']) {
  write(path.join(bin, name), '#!/bin/sh\nexit 1\n');
  fs.chmodSync(path.join(bin, name), 0o700);
}
process.env.PATH = `${bin}:${process.env.PATH}`;
// The tailnet is hub-fixture's fake adapter (../shared/fake-tailnet.mjs): the try ports it serves, and its calls.
export const tailnet = await import('../shared/fake-tailnet.mjs');
// Without the owner gate's reads of the host's node.
export const calls = () => tailnet.calls().filter((call) => call !== 'node');
export const relayOf = (port) => calls().filter((call) => call.startsWith(`serve ${port} `)).at(-1)?.split(' ').at(-1);
export const { createTryManager } = await import('./try.mjs');
export const { installWorktree } = await import('./try-worktree.mjs');
const { taskCopiesDir, taskCopy } = await import('./try-copies.mjs');
export const { fetchTryBranches: fetchTimed } = await import('./fetch-branches.mjs');
// The manager and the poll run each command as they would, without its time limit, so a slow host only slows a test.
export const execFileAsync = promisify(execFile);
export const untimed = (command, args, { timeout: _limit, ...options } = {}) => execFileAsync(command, args, options);
// A runner whose lsof lists only the given processes ({pid, cwd}), as a host would, and that runs every other command
// untimed.
export const listing = (processes) => async (command, args, options) => {
  if (command === 'lsof') return { stdout: processes.map((p) => `p${p.pid}\nn${p.cwd}`).join('\n') + '\n' };
  return untimed(command, args, options);
};
// A test's manager reads the host's processes, untimed, to stop its own builds, and the folders of only those it lists,
// none unless it passes its own run. Its tailnet is on unless the test says otherwise, and its relays take any free port,
// so test files running at once and the host's own hub never meet on a try port. Its relays take every request as a
// signed-in device's, unless the test passes its own signedIn.
const untimedPs = async (argv) => (await untimed('ps', argv, { maxBuffer: 64 * 1024 * 1024 })).stdout;
export const tryManager = (options = {}) => createTryManager({ run: listing([]), ps: untimedPs, tailnet: () => true, relayPort: () => 0, signedIn: () => true, ...options });
export const fetchTryBranches = (options = {}) => fetchTimed({ run: untimed, ...options });
// → a port nothing on 127.0.0.1 listens on now.
export async function freePort() {
  const server = http.createServer();
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}
// → the body a GET of url answers, on a connection of its own, so no kept-alive socket reaches a relay that has closed.
export const visit = (url) => new Promise((resolve, reject) => {
  http.get(url, { agent: false }, (res) => { let body = ''; res.on('data', (chunk) => { body += chunk; }); res.on('end', () => resolve(body)); }).on('error', reject);
});
let signalCount = 0;
// A unix socket a script signals the test through: the script runs signal(path, text), and next() resolves with the
// next signal's {text, closed}, closed resolving once the process that sent it has ended.
export async function signals() {
  const file = path.join(home, `signal-${signalCount++}.sock`);
  const heard = [];
  const waiting = [];
  const server = net.createServer((socket) => {
    let text = '';
    const closed = new Promise((resolve) => socket.on('close', resolve));
    socket.on('data', (chunk) => {
      text += chunk;
      if (!text.endsWith('\n')) return;
      const signal = { text: text.trim(), closed };
      if (waiting.length) waiting.shift()(signal); else heard.push(signal);
    });
  });
  await new Promise((resolve) => server.listen(file, resolve));
  server.unref();
  return { path: file, next: () => heard.length ? Promise.resolve(heard.shift()) : new Promise((resolve) => waiting.push(resolve)) };
}
// Script text that sends text to a signals() socket and holds the connection for as long as the process lives.
export const signal = (socket, text) => `require('node:net').connect(${JSON.stringify(socket.path)}).write(${JSON.stringify(text + '\n')});`;
// Script text of a dev server that allows one server per project, as next dev does: it exits while another of its servers
// runs.
export const oneServer = (port) => `const fs = require('node:fs');
const lock = require('node:path').join(process.env.HOME, 'main.lock');
let other = 0, dir = '';
try { [other, dir] = fs.readFileSync(lock, 'utf8').split('\\n'); process.kill(Number(other), 0); } catch { other = 0; }
if (other) { console.log('Another dev server is already running. PID: ' + other + ' Dir: ' + dir); process.exit(1); }
fs.writeFileSync(lock, process.pid + '\\n' + process.cwd());
console.log('port ${port}');
// Keeps the server running; poll: none
setInterval(() => {}, 1000);`;
// A port probe for the manager that answers while up() holds, and whose asked(port) resolves at the manager's first
// probe of port, which it makes once the script's port line is read.
export function prober(up = () => true) {
  const asks = new Map();
  const askOf = (port) => {
    if (!asks.has(port)) { let resolve; asks.set(port, { promise: new Promise((r) => { resolve = r; }), resolve }); }
    return asks.get(port);
  };
  return { answers: async (port) => { askOf(port).resolve(); return up(port); }, asked: (port) => askOf(port).promise };
}
export const { listBoards } = await import('./boards.mjs');
export const { buildScriptError } = await import('../board/build-script.mjs');
export const { ownerGate } = await import('../board/on-host.mjs');
export let site, repo, worktree, manifest, manager, clock;
export const setManager = (next) => { manager = next; };
export const advance = (ms) => { clock += ms; };
export const git = (dir, ...args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' }).trim();
export const script = () => path.join(worktree, '.kickflip', 'build');
// In a task's worktree it is committed too, as a task's build runs what is committed.
export const setScript = (body, dir = worktree) => {
  const file = path.join(dir, '.kickflip', 'build');
  write(file, `#!${process.execPath}\n${body}\n`);
  fs.chmodSync(file, 0o700);
  if (dir !== repo) commit(dir, 'build script', '.kickflip');
};
// The copy the task's build runs in.
export const copy = (key = 'w/A1') => taskCopy('orch', key);
export const state = () => read(path.join(site, 'data', 'try.json'));
export const thread = () => { try { return fs.readFileSync(path.join(site, 'data', 'threads', 'w__A1.jsonl'), 'utf8').trim().split('\n').map(JSON.parse); } catch { return []; } };
export const start = (input = {}) => manager.start({ route: 'orch', key: 'w/A1', ...input }, { manifest });
export const tick = () => manager.tick({ manifest });
const { buildName } = await import('../board/task-build.mjs');
// The name of the task's build now, which a Kill tapped on it sends.
export const buildNow = (key = 'w/A1') => buildName(state().cards[key], read(path.join(site, 'data', 'items.json')).items.find((it) => `w/${it.id}` === key)?.install) ?? null;
export const kill = (key = 'w/A1', build = buildNow(key)) => manager.kill({ route: 'orch', key, build }, { manifest });
export const until = (fn) => waitUntil(fn, 'timed out waiting for try state');
export const config = (extra = {}) => write(path.join(site, 'board.json'), { items: 'data/items.json', slug: 'w', ...extra });
// Commits what changed in dir, files named, if anything did. → its newest commit
export function commit(dir, name = 'change', files = '.') { git(dir, 'add', files); if (git(dir, 'diff', '--cached', '--name-only')) git(dir, 'commit', '--quiet', '-m', name); return git(dir, 'rev-parse', 'HEAD'); }

export function fakeRelays(t) {
  const relays = [];
  t.mock.method(http, 'createServer', () => {
    const port = 49000 + relays.length;
    const relay = Object.assign(new EventEmitter(), {
      listen(_port, _host, ready) { queueMicrotask(ready); return this; },
      address: () => ({ port }),
      close(done) { relay.closed = true; queueMicrotask(done); },
    });
    relays.push(relay);
    return relay;
  });
  return relays;
}

// The repo every test starts from, made once and copied: main at one commit, on origin too, with a branch named card.
const template = path.join(home, 'template');
write(path.join(template, 'file'), 'main');
git(template, 'init', '--quiet', '--initial-branch=main');
git(template, 'remote', 'add', 'origin', 'git@github.com:example/project.git');
commit(template);
git(template, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
git(template, 'branch', 'card');

beforeEach(() => {
  tailnet.reset();
  clock = Date.now();
  site = fs.mkdtempSync(path.join(home, 'site-'));
  repo = path.join(site, 'repo');
  fs.cpSync(template, repo, { recursive: true });
  worktree = path.join(home, '.claude', 'kickflip', 'worktrees', path.basename(site));
  git(repo, 'worktree', 'add', '--quiet', worktree, 'card');
  config();
  write(path.join(site, 'data', 'items.json'), { items: [{ id: 'A1' }, { id: 'A2' }] });
  write(path.join(site, 'data', 'agents', 'A1.json'), { worktree: { path: worktree, repo } });
  manifest = { sites: { orch: { dir: site, cmd: [process.execPath, path.join(root, 'board/server.mjs'), site], port: 1, owner: { repo }, github: 'example/project' } } };
  manager = tryManager({ now: () => clock, log() {} });
});
afterEach(async () => {
  await manager.stop();
  for (const name of ['orch-main', 'orch-main-a', 'orch-main-b']) {
    const dir = path.join(home, '.claude/kickflip/try', name);
    if (fs.existsSync(dir)) git(repo, 'worktree', 'remove', '--force', dir);
  }
  fs.rmSync(taskCopiesDir('orch'), { recursive: true, force: true });
});

