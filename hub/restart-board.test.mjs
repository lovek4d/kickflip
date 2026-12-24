import { home as scratch, web, write, inProcessHub, serverSignals } from './hub-fixture.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { freePorts } from '../shared/test-helpers.mjs';
import { restartBoard } from './restart-board.mjs';

const HUB_DIR = path.dirname(fileURLToPath(import.meta.url));
const boardServer = path.join(HUB_DIR, '..', 'board', 'server.mjs');
const id = '12345678-1234-1234-1234-123456789abc';
const hubId = '87654321-4321-4321-4321-cba987654321';

function fakeClaude(home) {
  const file = path.join(home, 'bin', 'claude');
  const sessions = path.join(home, '.claude', 'sessions');
  write(file, `#!${process.execPath}
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const argv = process.argv.slice(2);
const sessions = ${JSON.stringify(sessions)};
const pidFile = ${JSON.stringify(path.join(home, '.claude', 'kickflip', 'run', 'shop.pid'))};
fs.appendFileSync(${JSON.stringify(path.join(home, 'calls.jsonl'))}, JSON.stringify({ argv, cwd: process.cwd(), server: fs.existsSync(pidFile) ? fs.readFileSync(pidFile, 'utf8') : null }) + '\\n');
if (argv[0] === 'stop') {
  for (const f of fs.readdirSync(sessions)) {
    const r = JSON.parse(fs.readFileSync(path.join(sessions, f), 'utf8'));
    if (r.jobId === argv[1]) { try { process.kill(r.pid); } catch {} fs.unlinkSync(path.join(sessions, f)); }
  }
} else if (argv[0] === 'agents') console.log(JSON.stringify([{ sessionId: ${JSON.stringify(id)}, kind: 'background' }]));
else if (argv[0] === '--resume') {
  const c = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { detached: true, stdio: 'ignore' });
  c.unref();
  fs.writeFileSync(path.join(sessions, c.pid + '.json'), JSON.stringify({ pid: c.pid, sessionId: argv[1], jobId: argv[1].slice(0, 8), kind: 'bg' }));
  console.log('backgrounded · ' + argv[1].slice(0, 8) + ' · Shop');
}
`);
  fs.chmodSync(file, 0o755);
  return file;
}

// args go before the board server's script in its cmd (serverSignals' args).
function board(home, route, port, extra, args = []) {
  const dir = path.join(home, '.claude', 'kickflip', 'sites', route);
  write(path.join(dir, 'board.json'), { title: route, items: 'data/cards.json' });
  write(path.join(dir, 'data', 'cards.json'), { items: [] });
  return { dir, port, cmd: [process.execPath, ...args, boardServer, dir], ...extra };
}

// docs/adr/2026-12-09-0300-one-flow-starts-an-orchestrator-when-a-wait-needs-one.md
test("Restart stops a board's session, the hub board's too, restarts its server and ends its outage, leaving the start to the start flow", async (t) => {
  const home = scratch;
  fs.rmSync(path.join(home, '.claude'), { recursive: true, force: true });
  const [shopPort, hubPort] = await freePorts(2);
  const repo = path.join(home, 'repo');
  fs.mkdirSync(repo, { recursive: true });
  const claude = fakeClaude(home);
  const env = { KICKFLIP_CLAUDE: process.env.KICKFLIP_CLAUDE };
  Object.assign(process.env, { KICKFLIP_CLAUDE: claude });
  const sleeper = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' });
  // It runs until it is stopped, since its input stays open.
  const hubSleeper = spawn('cat', { stdio: ['pipe', 'ignore', 'ignore'] });
  t.after(() => {
    Object.assign(process.env, env);
    sleeper.kill();
    hubSleeper.kill();
    for (const f of fs.readdirSync(path.join(home, '.claude', 'sessions'))) {
      try { process.kill(JSON.parse(fs.readFileSync(path.join(home, '.claude', 'sessions', f), 'utf8')).pid); } catch {}
    }
  });
  write(path.join(home, '.claude', 'sessions', `${sleeper.pid}.json`), { pid: sleeper.pid, sessionId: id, jobId: id.slice(0, 8), kind: 'bg' });
  write(path.join(home, '.claude', 'sessions', `${hubSleeper.pid}.json`), { pid: hubSleeper.pid, sessionId: hubId, jobId: hubId.slice(0, 8), kind: 'bg' });
  const signal = await serverSignals(t);
  write(path.join(web, 'manifest.json'), { version: 1, sites: {
    shop: board(home, 'shop', shopPort, { title: 'The Shop', owner: { session: id, repo, label: 'Shop' } }, signal.args),
    'hub-orchestrator': board(home, 'hub-orchestrator', hubPort, { title: 'Hub', hub: true, owner: { session: hubId, repo, label: 'Hub' } }, signal.args),
  } });
  // A stopped server starts again as soon as its group is gone, not after the 1 s backoff.
  const hub = await inProcessHub(t, { backoff: () => 0 });
  const base = hub.base;
  const calls = () => fs.readFileSync(path.join(home, 'calls.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const restart = (route) => fetch(`${base}/_hub/restart-board`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ route }) });
  {
    await signal.up();
    await signal.up();
    await hub.reconcile();
    assert.ok((await fetch(`${base}/shop/_claude/health`)).ok, 'the Shop server answers');
    const { sites } = await (await fetch(`${base}/_hub/sidebar.json`)).json();
    assert.deepEqual(sites.map((s) => [s.route, s.restart]), [['hub-orchestrator', true], ['shop', true]]);
    const before = fs.readFileSync(path.join(home, '.claude', 'kickflip', 'run', 'shop.pid'), 'utf8');

    const stops = await fetch(`${base}/_hub/restart-board/shop`);
    assert.deepEqual([stops.status, await stops.json()], [200, { busy: false, task: null, helpers: [] }]);
    assert.equal((await fetch(`${base}/_hub/restart-board/nowhere`)).status, 404);

    const stranger = await fetch(`${base}/_hub/restart-board`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '100.70.1.4' }, body: JSON.stringify({ route: 'shop' }) });
    assert.deepEqual([stranger.status, await stranger.json()], [403, {}]);
    assert.equal(fs.existsSync(path.join(home, 'calls.jsonl')), false);
    write(path.join(web, 'resume-state.json'), { shop: { down_since: new Date().toISOString(), started_at: new Date().toISOString(), error: 'claude stop failed', lost_at: new Date().toISOString() } });
    const r = await restart('shop');
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), { route: 'shop', title: 'The Shop' });
    const made = calls();
    assert.deepEqual(made.map((c) => c.argv), [['stop', id.slice(0, 8)]], 'nothing resumed or started');
    assert.equal(made[0].cwd, repo);
    assert.equal(made[0].server, before);
    const after = fs.readFileSync(path.join(home, '.claude', 'kickflip', 'run', 'shop.pid'), 'utf8');
    assert.ok(after && after !== before, 'its server restarted');
    assert.equal(JSON.parse(fs.readFileSync(path.join(web, 'resume-state.json'), 'utf8')).shop, undefined, 'its outage ended');
    if (sleeper.exitCode === null && sleeper.signalCode === null) await once(sleeper, 'exit');
    assert.equal(sleeper.exitCode ?? sleeper.signalCode, 'SIGTERM');
    const manifest = JSON.parse(fs.readFileSync(path.join(web, 'manifest.json'), 'utf8'));
    assert.equal(typeof manifest.sites.shop.restart_at, 'number');
    assert.deepEqual(manifest.sites.shop.owner, { repo }, 'its stopped session is off its record');
    assert.equal(manifest.sites['hub-orchestrator'].restart_at, undefined);
    assert.ok((await fetch(`${base}/shop/_claude/health`)).ok);

    const hubRestart = await restart('hub-orchestrator');
    assert.equal(hubRestart.status, 200);
    assert.deepEqual(await hubRestart.json(), { route: 'hub-orchestrator', title: 'Hub' });
    assert.deepEqual(calls().slice(made.length).map((c) => c.argv), [['stop', hubId.slice(0, 8)]], 'its background session is stopped, and none started');
  }
});

function unitRun(running) {
  const steps = [];
  const run = async (argv) => { steps.push(argv[0]); return { status: 0, stdout: argv[0] === 'agents' ? '[]' : `backgrounded · ${id.slice(0, 8)} · Shop`, stderr: '' }; };
  return { steps, opts: { live: () => running.value, run, stop: async () => { steps.push('stop'); running.value = new Map(); } } };
}
function setupShop(port) {
  const repo = path.join(scratch, 'repo');
  fs.mkdirSync(repo, { recursive: true });
  write(path.join(scratch, '.claude', 'kickflip', 'manifest.json'), { version: 1, sites: { shop: board(scratch, 'shop', port, { title: 'The Shop', owner: { session: id, repo } }) } });
  return { value: new Map([[id, { sessionId: id, pid: 1, kind: 'bg', jobId: id.slice(0, 8) }]]) };
}

test("a server that hasn't answered keeps being waited on at its port, and the restart succeeds once it answers", async () => {
  const { steps, opts } = unitRun(setupShop(4321));
  let t = 0;
  const checked = [];
  const starting = [];
  const result = await restartBoard('shop', {
    ...opts,
    serverUp: async () => false,
    portUp: async (port) => { checked.push([port, t]); return t >= 45_000; },
    now: () => t,
    sleep: async (ms) => { t += ms; },
    onStarting: (title) => starting.push(title),
  });
  assert.deepEqual([result.route, result.title], ['shop', 'The Shop']);
  assert.deepEqual(starting, ['The Shop']);
  assert.ok(checked.every(([port]) => port === 4321) && checked.length > 1);
  assert.deepEqual(steps, ['stop']);
});

test("a server whose port never answers within the limit is reported still starting", async () => {
  const { steps, opts } = unitRun(setupShop(4321));
  let t = 0;
  await assert.rejects(restartBoard('shop', {
    ...opts,
    serverUp: async () => false,
    portUp: async () => false,
    now: () => t,
    sleep: async (ms) => { t += ms; },
    onStarting() {},
  }), (e) => e.status === 504 && e.stopped === true && /The Shop’s server is still starting after 2 minutes\. See kickflip logs shop\./.test(e.message));
  assert.ok(t >= 120_000 && t < 130_000, `waited ${t}ms`);
  assert.deepEqual(steps, ['stop']);
});

test("a server that answers at once is not waited on", async () => {
  const { opts } = unitRun(setupShop(4321));
  const starting = [];
  await restartBoard('shop', { ...opts, serverUp: async () => true, portUp: async () => { throw new Error('polled'); }, onStarting: (t) => starting.push(t) });
  assert.deepEqual(starting, []);
});

test('a board with no session gets Restart too: its server restarts, and nothing is stopped', async () => {
  const { restartable } = await import('./restart-board.mjs');
  const running = setupShop(4321);
  const m = JSON.parse(fs.readFileSync(path.join(web, 'manifest.json'), 'utf8'));
  m.sites.shop.owner = { repo: m.sites.shop.owner.repo };
  write(path.join(web, 'manifest.json'), m);
  assert.equal(restartable(m.sites.shop), true);
  const { steps, opts } = unitRun(running);
  const result = await restartBoard('shop', { ...opts, serverUp: async () => true, portUp: async () => true });
  assert.deepEqual([result, steps], [{ route: 'shop', title: 'The Shop' }, []]);
});

// [A restart always starts a new session](../docs/adr/2026-12-24-1302-a-restart-always-starts-a-new-session.md)
const readManifestFile = () => JSON.parse(fs.readFileSync(path.join(web, 'manifest.json'), 'utf8'));
const NEW = 'aaaaaaaa-1111-4111-8111-111111111111';
const justNow = () => Date.now();
// A claude for startOrchestrator: a start comes up as the session NEW, a resume as the one resumed, and fail names an error.
function startRun(started, fail = null) {
  write(path.join(scratch, '.claude', 'sessions', 'restarted.json'), { pid: 4242, sessionId: NEW, jobId: NEW.slice(0, 8) });
  return async (argv) => {
    if (argv[0] === 'agents') return { status: 0, stdout: '[]', stderr: '' };
    started.push(argv);
    if (fail) return { status: 1, stdout: '', stderr: fail };
    return { status: 0, stdout: argv[0] === '--resume' ? '' : `backgrounded · ${NEW.slice(0, 8)} · Shop`, stderr: '' };
  };
}

test('after a restart within the hour the next start is a new session, on a retry of a failed start too, and it hears what came since the restart began', async () => {
  const { startOrchestrator } = await import('./sessions.mjs');
  const running = setupShop(4321);
  const m = readManifestFile();
  m.sites.shop.watch = ['data/events.jsonl'];
  // The session's join hasn't been cleared from `starting` yet.
  m.starting = { shop: { session: id, repo: m.sites.shop.owner.repo, joined_at: new Date().toISOString() } };
  write(path.join(web, 'manifest.json'), m);
  const data = path.join(m.sites.shop.dir, 'data');
  fs.rmSync(path.join(data, '.watch-start.json'), { force: true });
  write(path.join(data, 'events.jsonl'), '{"id":"heard"}\n');
  write(path.join(data, `.watch-cursor-${id}.json`), { 'data/events.jsonl': 1 });
  const { opts } = unitRun(running);
  // The stopped session's watcher prints one more line to nobody as the session goes.
  const stop = async () => {
    fs.appendFileSync(path.join(data, 'events.jsonl'), '{"id":"between"}\n');
    write(path.join(data, `.watch-cursor-${id}.json`), { 'data/events.jsonl': 2 });
    running.value = new Map();
  };
  await restartBoard('shop', { ...opts, stop, serverUp: async () => true });
  assert.equal(readManifestFile().starting.shop, undefined);
  const started = [];
  const live = () => new Map();
  await assert.rejects(startOrchestrator('shop', { live, lastTurn: justNow, run: startRun(started, 'Not signed in') }), /Not signed in/);
  const r = await startOrchestrator('shop', { live, lastTurn: justNow, run: startRun(started), mark: { 'data/events.jsonl': 2 } });
  assert.deepEqual([r.session, r.fresh], [NEW, true]);
  assert.deepEqual(started.map((argv) => argv[0]), ['--bg', '--bg'], 'never a resume');
  assert.ok(started[1].includes('--settings') && started[1].includes('--model'), "on today's settings");
  assert.equal(readManifestFile().sites.shop.owner.session, NEW);
  assert.equal(JSON.parse(fs.readFileSync(path.join(data, `.watch-cursor-${NEW}.json`), 'utf8'))['data/events.jsonl'], 1, 'the line sent in between is still unheard');
});

test('a session that crashed within the hour is still resumed', async () => {
  const { startOrchestrator } = await import('./sessions.mjs');
  setupShop(4321);
  const started = [];
  const r = await startOrchestrator('shop', { live: () => new Map(), lastTurn: justNow, run: startRun(started) });
  assert.deepEqual([r.session, r.fresh, started[0].slice(0, 2)], [id, false, ['--resume', id]]);
});

test("a stop that fails leaves the session recorded, and what a restarted board hadn't heard is read from its start mark", async () => {
  const { boardAt, watcherCursor } = await import('./boards.mjs');
  const running = setupShop(4321);
  const { opts } = unitRun(running);
  await assert.rejects(restartBoard('shop', { ...opts, stop: async () => { throw new Error('claude stop failed'); }, serverUp: async () => true }), (e) => /claude stop failed/.test(e.message) && !e.stopped);
  assert.equal(readManifestFile().sites.shop.owner.session, id);
  const m = readManifestFile();
  m.sites.shop.watch = ['data/events.jsonl'];
  write(path.join(web, 'manifest.json'), m);
  write(path.join(m.sites.shop.dir, 'data', 'events.jsonl'), '{"id":"a"}\n{"id":"b"}\n');
  write(path.join(m.sites.shop.dir, 'data', `.watch-cursor-${id}.json`), { 'data/events.jsonl': 1 });
  await restartBoard('shop', { ...opts, serverUp: async () => true });
  assert.equal(watcherCursor(boardAt(m.sites.shop.dir, readManifestFile()))['data/events.jsonl'], 1);
});
