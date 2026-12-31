// [Exit stops the orchestrator, and the next wait starts a new one](../docs/adr/2026-12-24-2120-exit-stops-the-orchestrator-and-the-next-wait-starts-a-new-one.md)
import { home, web, write, inProcessHub, serverSignals } from './hub-fixture.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { freePorts, signInFetches } from '../shared/test-helpers.mjs';
import { exitOrchestrator } from './exit-orchestrator.mjs';
import { startOrchestrator } from './sessions.mjs';
import { nodeBin, storedPath } from '../bin/install.mjs';

const boardServer = fileURLToPath(new URL('../board/server.mjs', import.meta.url));
const SHOP = '12345678-1234-1234-1234-123456789abc';
const QUIET = '87654321-4321-4321-4321-cba987654321';
const NEW = 'aaaaaaaa-1111-4111-8111-111111111111';
const repo = path.join(home, 'repo');
const sessions = path.join(home, '.claude', 'sessions');
const manifestFile = path.join(web, 'manifest.json');
const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const site = (route) => path.join(web, 'sites', route);
const reset = () => {
  fs.rmSync(path.join(home, '.claude'), { recursive: true, force: true });
  fs.mkdirSync(repo, { recursive: true });
};

// A stand-in claude: stop ends the session with that short id, and a start comes up as the session NEW, a process that
// runs until it is stopped.
function fakeClaude() {
  const file = path.join(home, 'bin', 'fake-claude');
  write(file, `#!${process.execPath}
const fs = require('node:fs');
const path = require('node:path');
const argv = process.argv.slice(2);
const sessions = ${JSON.stringify(sessions)};
fs.appendFileSync(${JSON.stringify(path.join(home, 'calls.jsonl'))}, JSON.stringify(argv) + '\\n');
if (argv[0] === 'stop') {
  for (const f of fs.readdirSync(sessions)) {
    const r = JSON.parse(fs.readFileSync(path.join(sessions, f), 'utf8'));
    if (r.jobId === argv[1]) { process.kill(r.pid); fs.unlinkSync(path.join(sessions, f)); }
  }
} else if (argv[0] === 'agents') console.log('[]');
else if (argv[0] === '--bg') {
  const c = require('node:child_process').spawn('tail', ['-f', '/dev/null'], { detached: true, stdio: 'ignore' });
  c.unref();
  fs.writeFileSync(path.join(sessions, c.pid + '.json'), JSON.stringify({ pid: c.pid, sessionId: '${NEW}', jobId: '${NEW.slice(0, 8)}', kind: 'bg' }));
  console.log('backgrounded · ${NEW.slice(0, 8)} · Shop');
}
`);
  fs.chmodSync(file, 0o755);
  return file;
}
const calls = () => fs.readFileSync(path.join(home, 'calls.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)[0]);

// A running session as Claude Code records one.
function running(session) {
  const child = spawn('tail', ['-f', '/dev/null'], { stdio: 'ignore' });
  write(path.join(sessions, `${child.pid}.json`), { pid: child.pid, sessionId: session, jobId: session.slice(0, 8), kind: 'bg' });
}

test('on a real hub and boards, exit stops the session alone; a wait it had read and not answered starts a new one, and a board with none stays asleep', async (t) => {
  reset();
  await signInFetches(home);
  const was = process.env.KICKFLIP_CLAUDE;
  process.env.KICKFLIP_CLAUDE = fakeClaude();
  t.after(() => {
    process.env.KICKFLIP_CLAUDE = was;
    for (const f of fs.readdirSync(sessions)) process.kill(read(path.join(sessions, f)).pid);
  });
  running(SHOP);
  running(QUIET);
  const signal = await serverSignals(t);
  const [shopPort, quietPort] = await freePorts(2);
  const board = (route, port, session, items) => {
    write(path.join(site(route), 'board.json'), { title: route, items: 'data/cards.json', slug: 'w' });
    write(path.join(site(route), 'data', 'cards.json'), { items });
    write(path.join(site(route), 'data', 'watcher.json'), {});
    // cmd is the one a start writes (board-site.mjs boardFiles), so the start changes nothing the hub restarts a server
    // for; the readiness signal rides env, which a start leaves alone.
    return { dir: site(route), title: route, port, cmd: [nodeBin(), storedPath(boardServer), site(route)], env: { NODE_OPTIONS: signal.args.join(' ') }, watch: ['data/events.jsonl'], owner: { session, repo, label: route } };
  };
  const at = (minutes) => new Date(Date.now() - 60_000 * minutes).toISOString();
  write(manifestFile, { version: 1, sites: {
    shop: board('shop', shopPort, SHOP, [{ id: 'A1', title: 'Sell socks', lane: 'progress' }]),
    quiet: board('quiet', quietPort, QUIET, []),
  } });
  // The session read the owner's message and was exited before it answered.
  write(path.join(site('shop'), 'data', 'events.jsonl'), `${JSON.stringify({ id: 'm1', ts: at(5), kind: 'item-message', data: { key: 'w/A1', text: 'In red too?' } })}\n`);
  write(path.join(site('shop'), 'data', 'delivered.json'), { since: at(60), events: { m1: at(4) } });
  write(path.join(site('shop'), 'data', 'messages.json'), { since: at(60), messages: { m1: { read: at(4), taken: null, answered: null } } });

  const hub = await inProcessHub(t, { backoff: () => 0 });
  await signal.up();
  await signal.up();
  await hub.reconcile();
  const shown = async (route) => (await fetch(`${hub.base}/${route}/api/board`)).json();
  // Each look at the board is a request, until its server's first pass has listed the wait.
  let shop = await shown('shop');
  for (let i = 0; i < 200 && !shop.orchestratorWaits.length; i++) shop = await shown('shop');
  assert.deepEqual(read(path.join(site('shop'), 'data', 'orchestrator-waits.json')).waits.map((w) => [w.key, w.kind, Boolean(w.picked)]), [['w/A1', 'reply', true]], 'picked up, and still owed');
  assert.deepEqual([shop.join.command, shop.wakingSince], ['claude attach 12345678', null]);

  const servers = () => ['shop', 'quiet'].map((route) => fs.readFileSync(path.join(web, 'run', `${route}.pid`), 'utf8'));
  const before = servers();
  const url = `${hub.base}/_hub/exit-orchestrator`;
  const exit = (route, headers = {}) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify({ route }) });
  const stops = await fetch(`${url}/shop`);
  assert.deepEqual([stops.status, await stops.json()], [200, { busy: false, task: null, helpers: [] }]);
  assert.equal((await fetch(`${url}/nowhere`)).status, 404);
  assert.equal((await exit('shop', { 'x-forwarded-for': '100.70.1.4' })).status, 403, 'a stranger exits nothing');
  assert.equal(fs.existsSync(path.join(home, 'calls.jsonl')), false);

  for (const route of ['shop', 'quiet']) {
    const r = await exit(route);
    assert.deepEqual([r.status, await r.json()], [200, { route }]);
  }
  assert.deepEqual(calls(), ['stop', 'stop'], 'each session stopped, and none started by the exit itself');
  assert.deepEqual(read(manifestFile).sites.shop.owner, { repo }, 'the stopped session is off the record');
  const [exited, asleep] = [await shown('shop'), await shown('quiet')];
  assert.deepEqual([exited.join, exited.orchestrator, typeof exited.wakingSince], [null, 'waking', 'string'], 'the panel reads Waking up');
  assert.deepEqual([asleep.join, asleep.orchestrator, asleep.wakingSince], [null, 'asleep', null], 'the panel reads Asleep');

  await hub.tick();
  await hub.reconcile();
  assert.deepEqual(calls().filter((c) => c === '--bg' || c === '--resume'), ['--bg'], 'one new session, never the stopped one resumed');
  const { sites } = read(manifestFile);
  assert.deepEqual([sites.shop.owner.session, sites.quiet.owner.session], [NEW, undefined]);
  assert.deepEqual(hub.lines.filter((line) => /restarting it/.test(line)), [], 'the start restarts no server');
  assert.equal((await shown('shop')).join.command, 'claude attach aaaaaaaa');
  assert.deepEqual([servers(), sites.shop.restart_at, sites.quiet.restart_at], [before, undefined, undefined], 'both board servers ran on');
});

// One board, /shop, its session recorded and running, for an exit in process. → {opts, stopped}: live and stop for
// exitOrchestrator, and the sessions it stopped
function setupShop(extra = {}) {
  reset();
  write(path.join(site('shop'), 'board.json'), { title: 'The Shop', items: 'data/cards.json' });
  write(path.join(site('shop'), 'data', 'cards.json'), { items: [] });
  const shop = { dir: site('shop'), port: 4321, cmd: ['node', boardServer], title: 'The Shop', watch: ['data/events.jsonl'], owner: { session: SHOP, repo } };
  write(manifestFile, { version: 1, ...extra, sites: { shop, ...extra.sites } });
  let up = new Map([[SHOP, { sessionId: SHOP, pid: 1, kind: 'bg', jobId: SHOP.slice(0, 8) }]]);
  const stopped = [];
  return { stopped, opts: { live: () => up, stop: async (record) => { stopped.push(record.sessionId); up = new Map(); } } };
}
// A claude for startOrchestrator: a start comes up as the session NEW, and fail names an error.
function startRun(started, fail = '') {
  write(path.join(sessions, 'new.json'), { pid: 4242, sessionId: NEW, jobId: NEW.slice(0, 8) });
  return async (argv) => {
    if (argv[0] === 'agents') return { status: 0, stdout: '[]', stderr: '' };
    started.push(argv);
    if (fail) return { status: 1, stdout: '', stderr: fail };
    return { status: 0, stdout: argv[0] === '--resume' ? '' : `backgrounded · ${NEW.slice(0, 8)} · Shop`, stderr: '' };
  };
}

test('an exit ends the outage and leaves the board’s server alone, and one with no session recorded stops nothing', async () => {
  const { opts, stopped } = setupShop();
  write(path.join(web, 'resume-state.json'), { shop: { down_since: new Date().toISOString(), error: 'claude stop failed', lost_at: new Date().toISOString() } });
  assert.deepEqual(await exitOrchestrator('shop', opts), { route: 'shop' });
  assert.equal(read(path.join(web, 'resume-state.json')).shop, undefined);
  assert.equal(read(manifestFile).sites.shop.restart_at, undefined);
  assert.deepEqual(await exitOrchestrator('shop', opts), { route: 'shop' });
  assert.deepEqual(stopped, [SHOP]);
  await assert.rejects(exitOrchestrator('nowhere', opts), /That board is not open/);
});

test('a refused exit says why and leaves the session recorded', async () => {
  const { opts } = setupShop();
  await assert.rejects(exitOrchestrator('shop', { ...opts, stop: async () => { throw new Error('claude stop failed'); } }), /claude stop failed/);
  assert.equal(read(manifestFile).sites.shop.owner.session, SHOP);
  write(path.join(site('blog'), 'board.json'), { title: 'Blog', items: 'data/cards.json' });
  const shared = setupShop({ sites: { blog: { dir: site('blog'), port: 4322, cmd: ['node', boardServer], title: 'Blog', owner: { session: SHOP, repo } } } });
  write(path.join(site('blog'), 'board.json'), { title: 'Blog', items: 'data/cards.json' });
  await assert.rejects(exitOrchestrator('shop', shared.opts), /^Error: This session is also recorded by Blog \(\/blog\); exit refused\.$/);
  assert.deepEqual(shared.stopped, []);
});

// [A restart always starts a new session](../docs/adr/2026-12-24-1302-a-restart-always-starts-a-new-session.md)
test('after an exit within the hour the next start is a new session, on a retry of a failed start too, and it hears what came since the exit began', async () => {
  // The session's join hasn't been cleared from `starting` yet.
  const { opts } = setupShop({ starting: { shop: { session: SHOP, repo, joined_at: new Date().toISOString() } } });
  const data = path.join(site('shop'), 'data');
  write(path.join(data, 'events.jsonl'), '{"id":"heard"}\n');
  write(path.join(data, `.watch-cursor-${SHOP}.json`), { 'data/events.jsonl': 1 });
  // The stopped session's watcher prints one more line to nobody as the session goes.
  const stop = async (record) => {
    fs.appendFileSync(path.join(data, 'events.jsonl'), '{"id":"between"}\n');
    write(path.join(data, `.watch-cursor-${SHOP}.json`), { 'data/events.jsonl': 2 });
    await opts.stop(record);
  };
  await exitOrchestrator('shop', { ...opts, stop });
  assert.equal(read(manifestFile).starting.shop, undefined);
  const started = [];
  const start = { live: () => new Map(), lastTurn: () => Date.now() };
  await assert.rejects(startOrchestrator('shop', { ...start, run: startRun(started, 'Not signed in') }), /Not signed in/);
  const r = await startOrchestrator('shop', { ...start, run: startRun(started), mark: { 'data/events.jsonl': 2 } });
  assert.deepEqual([r.session, r.fresh], [NEW, true]);
  assert.deepEqual(started.map((argv) => argv[0]), ['--bg', '--bg'], 'never a resume');
  assert.ok(started[1].includes('--settings') && started[1].includes('--model'), "on today's settings");
  assert.equal(read(manifestFile).sites.shop.owner.session, NEW);
  assert.equal(read(path.join(data, `.watch-cursor-${NEW}.json`))['data/events.jsonl'], 1, 'the line sent in between is still unheard');
});

test('a session that crashed within the hour is still resumed', async () => {
  setupShop();
  write(path.join(web, 'fresh-state.json'), { shop: { session: SHOP, at: new Date().toISOString() } });
  const started = [];
  const r = await startOrchestrator('shop', { live: () => new Map(), lastTurn: () => Date.now(), run: startRun(started) });
  assert.deepEqual([r.session, r.fresh, started[0].slice(0, 2)], [SHOP, false, ['--resume', SHOP]]);
});

test("what a board whose orchestrator exited hadn't heard is read from its start mark", async () => {
  const { boardAt, watcherCursor } = await import('./boards.mjs');
  const { opts } = setupShop();
  const data = path.join(site('shop'), 'data');
  write(path.join(data, 'events.jsonl'), '{"id":"a"}\n{"id":"b"}\n');
  write(path.join(data, `.watch-cursor-${SHOP}.json`), { 'data/events.jsonl': 1 });
  await exitOrchestrator('shop', opts);
  assert.equal(watcherCursor(boardAt(site('shop'), read(manifestFile)))['data/events.jsonl'], 1);
});
