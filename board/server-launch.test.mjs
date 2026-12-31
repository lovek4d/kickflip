import { home } from '../shared/scratch-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { startBoard } from '../shared/start-board.mjs';
import { freePorts } from '../shared/test-helpers.mjs';
import { editJSON } from './files.mjs';
import { withStarts } from './started-fixture.mjs';
import { writeBrief } from './store.mjs';

// docs/adr/2026-12-30-1843-a-board-server-launches-agents-only-while-it-answers.md

const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' }).trim();
const agentFile = (site, name) => path.join(site, 'data', 'agents', `${name}.json`);
const write = (file, value) => fs.writeFileSync(file, JSON.stringify(value));

// A local board at route over a git repo of its own, holding items.
function newBoard(route, items) {
  const site = path.join(home, route);
  const clone = path.join(home, `${route}-clone`);
  fs.mkdirSync(path.join(site, 'data', 'agents'), { recursive: true });
  fs.mkdirSync(clone);
  git(clone, 'init', '--quiet', '-b', 'main');
  git(clone, 'config', 'user.name', 'Test');
  git(clone, 'config', 'user.email', 'test@example.com');
  git(clone, 'commit', '--quiet', '--allow-empty', '-m', 'base');
  const manifest = path.join(home, '.claude', 'kickflip', 'manifest.json');
  fs.mkdirSync(path.dirname(manifest), { recursive: true });
  write(manifest, { sites: { [route]: { dir: site, port: 1, cmd: ['node', '/x/board/server.mjs'], branch: 'main', local: true, owner: { repo: clone } } } });
  write(path.join(site, 'board.json'), { title: route, items: 'data/items.json', slug: 't' });
  write(path.join(site, 'data', 'items.json'), { items: withStarts(items) });
  return { site, clone };
}

// startServer's launch: each agent it answers for is a process that idles until the test ends, named by its run's key
// and agent in runs. before() is awaited as each launch is asked for.
function launcher(t, before = async () => {}) {
  const runs = [];
  const children = [];
  t.after(() => children.forEach((child) => child.kill('SIGKILL')));
  async function launch({ run, log }) {
    await before();
    const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1 << 30)'], { detached: true, stdio: 'ignore' });
    children.push(child);
    await once(child, 'spawn');
    const sessionId = `sess-${children.length}`;
    fs.mkdirSync(path.dirname(log), { recursive: true });
    fs.appendFileSync(log, `${JSON.stringify({ type: 'system', subtype: 'init', session_id: sessionId })}\n`);
    runs.push(`${run.key} ${run.agent}`);
    return { pid: child.pid, sessionId, log };
  }
  return { runs, launch };
}

// Holds every worktree made from clone part-way, so a test can stop the server while it makes one: each checkout's
// hook asks a server of the test's, which answers none until release. begun resolves as the first asks.
async function holdWorktrees(t, clone) {
  const gate = Promise.withResolvers();
  const held = http.createServer((_req, res) => { gate.promise.then(() => res.end()); });
  const begun = once(held, 'request');
  held.listen(0, '127.0.0.1');
  await once(held, 'listening');
  t.after(() => { held.closeAllConnections(); held.close(); });
  const { port } = /** @type {import('node:net').AddressInfo} */ (held.address());
  fs.writeFileSync(path.join(clone, '.git', 'hooks', 'post-checkout'), `#!/bin/sh\nexec '${process.execPath}' -e "fetch('http://127.0.0.1:${port}/')"\n`, { mode: 0o755 });
  return { begun, release: () => gate.resolve(undefined) };
}

// Tells a running board to stop while it makes a worktree for what change wrote, and resolves once it has stopped.
async function stopWhileMaking(t, board, clone, change) {
  const held = await holdWorktrees(t, clone);
  board.changed(await change());
  await held.begun;
  const closed = board.close();
  held.release();
  await closed;
}

// A second server on the site, once its start's passes have finished. → what it launched
async function next(t, site) {
  const agents = launcher(t);
  const board = await startBoard(t, { site, launch: agents.launch });
  await board.settled();
  return agents.runs;
}

test('a server told to stop while it makes a pulled task\'s worktree launches no builder, and the next server does', async (t) => {
  const { site, clone } = newBoard('pulled', [{ id: 'P1', title: 'feat: one', phase: 'discussing' }]);
  const { runs, launch } = launcher(t);
  const board = await startBoard(t, { site, launch });
  await board.settled();
  const items = path.join(site, 'data', 'items.json');
  await stopWhileMaking(t, board, clone, async () => {
    await editJSON(items, (file) => { Object.assign(file.items[0], { phase: 'ready', go_ahead: { by: 'tap', at: new Date().toISOString() } }); });
    return items;
  });
  assert.deepEqual(runs, []);
  assert.deepEqual(await next(t, site), ['t/P1 main']);
});

test('a server told to stop while it makes a helper\'s worktree launches no helper, and the next server does', async (t) => {
  const { site, clone } = newBoard('helped', [{ id: 'H1', title: 'feat: one', lane: 'progress' }]);
  const tree = path.join(home, 'helped-tree');
  git(clone, 'worktree', 'add', '--quiet', '-b', 'H1', tree, 'main');
  write(agentFile(site, 'H1'), { kind: 'claude', model: 'opus', started: new Date().toISOString(), worktree: { path: tree, branch: 'H1', repo: clone } });
  const { runs, launch } = launcher(t);
  const board = await startBoard(t, { site, launch });
  await board.settled();
  const helper = agentFile(site, 'H1@docs');
  await stopWhileMaking(t, board, clone, async () => {
    write(helper, { label: 'docs', kind: 'helper', task: 'Write the docs', writes: true, model: 'sonnet', requested: new Date().toISOString() });
    return helper;
  });
  assert.deepEqual(runs, []);
  assert.deepEqual(await next(t, site), ['t/H1 docs']);
});

test('a server told to stop during a launch starts no further agent, and the next server starts it', async (t) => {
  const { site } = newBoard('grilled', [{ id: 'G1', title: 'One', phase: 'discussing' }, { id: 'G2', title: 'Two', phase: 'discussing' }]);
  for (const id of ['G1', 'G2']) {
    const draft = path.join(home, `${id}.md`);
    fs.writeFileSync(draft, 'Ask which way.');
    await writeBrief(site, `t/${id}`, { kind: 'grill', file: draft });
  }
  let stop, stopped;
  const { runs, launch } = launcher(t, async () => { stopped ??= stop?.(); });
  const board = await startBoard(t, { site, launch, onAnswering: (close) => { stop = close; } });
  await stopped;
  await board.settled();
  assert.equal(runs.length, 1);
  assert.deepEqual([...runs, ...await next(t, site)].sort(), ['t/G1 main', 't/G2 main']);
});

test('a new server answers on its port before it launches an agent, so the agent\'s tools connect', async (t) => {
  const { site, clone } = newBoard('booted', [{ id: 'B1', title: 'feat: one', lane: 'progress' }]);
  write(agentFile(site, 'B1'), { started: new Date().toISOString(), kind: 'claude', model: 'opus', dispatched: 'hub', worktree: { path: clone, branch: 'main', repo: clone } });
  const [port] = await freePorts(1);
  const answered = [];
  let answering = false;
  // An agent's first call as it starts: its tools' handshake with the board. A server not yet answering would hold it
  // until this launch ends, so it is asked only of one that says it answers.
  const { runs, launch } = launcher(t, async () => {
    if (!answering) { answered.push('not yet answering'); return; }
    const initialize = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } };
    answered.push((await fetch(`http://127.0.0.1:${port}/mcp/builder`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(initialize) })).status);
  });
  const board = await startBoard(t, { site, port, launch, onAnswering: () => { answering = true; } });
  await board.settled();
  assert.deepEqual([runs, answered], [['t/B1 main'], [200]]);
});
