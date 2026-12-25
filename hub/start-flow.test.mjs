// docs/adr/2026-12-09-0300-one-flow-starts-an-orchestrator-when-a-wait-needs-one.md
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { readAudit } from '../shared/audit.mjs';
import { fileURLToPath } from 'node:url';
import { tempDir } from '../shared/temp-dir.mjs';

const SKILL = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const originalHome = process.env.HOME;
const home = fs.realpathSync(tempDir('start-flow-'));
process.env.HOME = home;
after(() => { process.env.HOME = originalHome; });
const {
  checkSessions, orchestratorStep, idleStopDue, needsOrchestrator, startOrchestrator, clearOutage, freshFor, wakeHeld, orchestratorOut,
  COMEBACK_WAIT, RESTART_AFTER,
} = await import('./sessions.mjs');
const { CACHE_TTL } = await import('./session-activity.mjs');
const { readRestarts, autoRestartsFile } = await import('./auto-restarts.mjs');
const { boardAt } = await import('./boards.mjs');
const { tellOnWrite } = await import('../board/files.mjs');

const NOW = new Date('2026-12-09T03:00:00.000Z');
const T0 = NOW.getTime();
const MIN = 60_000;
const ago = (ms) => new Date(T0 - ms).toISOString();
const web = (...p) => path.join(home, '.claude', 'kickflip', ...p);
const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const write = (file, v) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, typeof v === 'string' ? v : JSON.stringify(v)); };
const wait = (kind, since = ago(0), more = {}) => ({ key: 'b/T-1', kind, since, picked: null, ...more });
const boardCmd = (dir) => [process.execPath, path.join(SKILL, 'board', 'server.mjs'), dir];

// A fresh hub folder with the boards named, each with its folder, an empty event log and, unless owner is null, a
// recorded session s-<route>. → the manifest
function setup(routes, { owner = (route) => ({ session: `s-${route}`, repo: home }), extra = {} } = {}) {
  fs.rmSync(web(), { recursive: true, force: true });
  const sites = Object.fromEntries(routes.map((route) => {
    const dir = path.join(home, 'sites', route);
    write(path.join(dir, 'board.json'), { title: route[0].toUpperCase() + route.slice(1) });
    write(path.join(dir, 'data', 'events.jsonl'), '');
    return [route, { dir, port: 1, cmd: boardCmd(dir), title: route[0].toUpperCase() + route.slice(1), owner: owner(route) ?? { repo: home }, ...extra[route] }];
  }));
  const manifest = { sites };
  write(web('manifest.json'), manifest);
  return manifest;
}

// docs/adr/2026-12-23-0900-one-table-says-which-waits-and-events-wake-the-orchestrator.md: a stored list from an older
// board can still hold a limbo wait, a kind with no row.
test('a wait needs the orchestrator unless its kind has no row or it is in another hand', () => {
  assert.equal(needsOrchestrator(wait('intake')), true);
  assert.equal(needsOrchestrator(wait('brief', ago(0), { owed: ago(0) })), true);
  assert.equal(needsOrchestrator(wait('limbo')), false, 'a kind the table dropped never starts one');
  assert.equal(needsOrchestrator(wait('checking', ago(0), { owed: null })), false, 'a lander is landing it');
});

test('a board with nothing waiting and no session running stays without an orchestrator, and ends any outage it had', async () => {
  const step = (entry, more = {}) => orchestratorStep(entry, { listening: false, live: false, waiting: false, counts: { 'data/events.jsonl': 0 }, now: T0, ...more });
  assert.deepEqual(await step(undefined), { action: 'none', entry: null });
  assert.deepEqual(await step({ down_since: ago(MIN), started_at: ago(MIN), error: 'claude --bg failed', lost_at: ago(0) }), { action: 'none', entry: null });
});

test('a wait starts a board none listens on at once, once per outage, and one that does not come back is lost once', async () => {
  const counts = { 'data/events.jsonl': 3 };
  const step = (entry, ms, more = {}) => orchestratorStep(entry, { listening: false, live: false, waiting: true, counts, now: T0 + ms, ...more });
  const first = await step(undefined, 0);
  assert.deepEqual([first.action, first.deaf, first.entry], ['start', false, { down_since: NOW.toISOString(), mark: counts, started_at: NOW.toISOString() }]);
  assert.equal((await step(first.entry, MIN)).action, 'none', 'one start per outage');
  const late = await step(first.entry, COMEBACK_WAIT);
  assert.deepEqual([late.action, late.entry.lost_at], ['lost', new Date(T0 + COMEBACK_WAIT).toISOString()]);
  assert.equal((await step(late.entry, COMEBACK_WAIT + MIN)).action, 'none', 'lost once');
  assert.equal((await step({ ...first.entry, error: 'no folder' }, 15_000)).action, 'lost', 'a failed start is lost at once');
  assert.deepEqual(await step(late.entry, COMEBACK_WAIT + MIN, { listening: true }), { action: 'none', entry: null }, 'listening ends the outage');
});

test("a deaf session is stopped and started only once it idles and has been deaf 2 minutes or an event landed since, and nothing holds it; with nothing waiting it is left alone", async () => {
  const before = { 'data/events.jsonl': 2 };
  const landed = { 'data/events.jsonl': 3 };
  let holds = false;
  const step = (entry, secs, counts, more = {}) => orchestratorStep(entry, {
    listening: false, live: true, waiting: true, idle: true, held: async () => holds, counts, now: T0 + secs * 1000, ...more,
  });
  const first = await step(undefined, 0, before);
  assert.equal(first.action, 'none', 'an event already there when it was first seen deaf waits out the 2 minutes');
  assert.equal((await step(first.entry, 30, landed, { idle: false })).action, 'none', 'a busy session waits, as a turn may be running');
  holds = true;
  assert.equal((await step(first.entry, 45, landed)).action, 'none', 'a held stop waits');
  holds = false;
  const restart = await step(first.entry, 60, landed);
  assert.deepEqual([restart.action, restart.deaf, restart.landed, restart.entry.restarted], ['start', true, true, true]);
  const idled = await step(first.entry, RESTART_AFTER / 1000, before);
  assert.deepEqual([idled.action, idled.landed], ['start', false]);
  const quiet = await step(first.entry, 600, landed, { waiting: false });
  assert.deepEqual([quiet.action, quiet.entry.deaf_since], ['none', NOW.toISOString()], 'nothing waits: left alone, still counted deaf');
});

test('a session that ran deaf and stopped after its failed start was lost starts a new outage, and one still waiting to come back keeps its record', async () => {
  const step = (entry, more = {}) => orchestratorStep(entry, { listening: false, live: false, waiting: true, counts: { 'data/events.jsonl': 1 }, now: T0, ...more });
  const failed = { down_since: ago(10 * MIN), deaf_since: ago(10 * MIN), started_at: ago(8 * MIN), restarted: true, error: 'claude stop failed', lost_at: ago(8 * MIN) };
  assert.equal((await step(failed)).action, 'start');
  const pending = { down_since: ago(3 * MIN), deaf_since: ago(3 * MIN), started_at: ago(MIN), restarted: true };
  const kept = await step(pending);
  assert.deepEqual([kept.action, kept.entry.started_at], ['none', pending.started_at]);
});

test('a listening orchestrator idle past the prompt cache is stopped, unless it is busy or a wait holds it', () => {
  const due = (over = {}) => idleStopDue({ busy: false, lastTurn: T0 - CACHE_TTL - MIN, waits: [], now: T0, ...over });
  assert.equal(due(), 61);
  assert.equal(due({ lastTurn: T0 - CACHE_TTL + MIN }), null, 'its cache has not lapsed');
  assert.equal(due({ lastTurn: null }), null, 'no transcript to read');
  assert.equal(due({ busy: true }), null);
  assert.equal(due({ waits: [wait('reply', ago(30_000))] }), 61, 'a wait under a minute old is for the next start to pick up');
  assert.equal(due({ waits: [wait('reply', ago(2 * MIN))] }), null);
  assert.equal(due({ waits: [wait('staging', ago(3 * 60 * MIN), { picked: ago(2 * 60 * MIN) })] }), null, 'picked but unfinished');
  assert.equal(due({ waits: [wait('calls', ago(10_000))] }), null, 'a builder finished and waiting on verify');
  assert.equal(due({ waits: [wait('limbo', ago(5 * 60 * MIN))] }), 61);
  assert.equal(due({ waits: [wait('checking', ago(5 * 60 * MIN), { owed: null, picked: ago(0) })] }), 61, 'a wait in another hand holds nothing');
});

test('the check starts each board a wait needs, one that never had a session included, starts none for limbo, and audits each start', async () => {
  const manifest = setup(['shop', 'fresh', 'idle', 'broken'], { owner: (route) => (route === 'fresh' ? null : { session: `s-${route}`, repo: home }) });
  const waits = { shop: [wait('intake')], fresh: [wait('brief')], idle: [wait('limbo')], broken: [wait('reply')] };
  const started = [];
  const check = (ms = 0) => checkSessions({
    manifest, now: new Date(T0 + ms), live: () => new Map(), listening: () => false, waits: (b) => waits[b.route],
    start: async (route, options) => { started.push([route, options]); if (route === 'broken') throw new Error('claude --bg failed (1): no auth'); return { fresh: route === 'fresh' }; },
    gateOf: () => ({ state: 'normal' }),
  });
  const out = await check();
  assert.deepEqual(out, { started: ['shop', 'fresh'], restarted: [], stopped: [], lost: [], failed: ['broken: could not start its orchestrator (claude --bg failed (1): no auth)'] });
  assert.deepEqual(started.map(([route, o]) => [route, o.deaf, o.mark]), ['shop', 'fresh', 'broken'].map((route) => [route, false, { 'data/events.jsonl': 0, 'data/waits-history.jsonl': 0 }]));
  const audited = (route) => readAudit(path.join(manifest.sites[route].dir, 'data', 'audit.jsonl'), { now: NOW }).map((e) => [e.call, e.result, e.reason]);
  assert.deepEqual(audited('shop'), [['session-start', 'resumed', 'A wait needed the orchestrator while none listened.']]);
  assert.deepEqual(audited('fresh'), [['session-start', 'started fresh', 'A wait needed the orchestrator while none listened.']]);
  assert.match(audited('broken')[0][2], /no auth$/);
  assert.equal(read(web('resume-state.json')).idle, undefined, 'a board with only limbo has no outage');
  assert.equal((await check(MIN)).started.length, 0, 'one start per outage');
});

// docs/adr/2026-12-21-2231-a-task-reads-waking-up-while-its-orchestrator-starts.md
test('the check tells a board when its orchestrator starts being started and when that start is lost, so an open page redraws', async (t) => {
  const manifest = setup(['shop', 'idle']);
  const told = [];
  for (const route of ['shop', 'idle']) t.after(tellOnWrite(manifest.sites[route].dir, () => told.push(route)));
  const check = (ms) => checkSessions({
    manifest, now: new Date(T0 + ms), live: () => new Map(), listening: () => false, waits: (b) => (b.route === 'shop' ? [wait('intake')] : []),
    start: async () => ({ fresh: false }), gateOf: () => ({ state: 'normal' }),
  });
  await check(0);
  assert.deepEqual(told, ['shop']);
  await check(MIN);
  assert.deepEqual(told, ['shop'], 'nothing changed, nothing told');
  await check(COMEBACK_WAIT);
  assert.deepEqual(told, ['shop', 'shop']);
});

test("the check stops a running deaf session through the start, logs it to auto-restarts.jsonl, and records it lost when it doesn't come back", async () => {
  const manifest = setup(['deaf']);
  fs.rmSync(path.dirname(autoRestartsFile()), { recursive: true, force: true });
  const started = [];
  let listening = false;
  const check = (ms) => checkSessions({
    manifest, now: new Date(T0 + ms), live: () => new Map([['s-deaf', { pid: 1, kind: 'bg', status: 'idle' }]]), listening: () => listening,
    waits: () => [wait('intake')], start: async (route, o) => { started.push([route, o.deaf]); return { fresh: false }; },
    held: async () => null, gateOf: () => ({ state: 'normal' }),
  });
  await check(0);
  assert.deepEqual((await check(RESTART_AFTER)).restarted, ['deaf']);
  assert.deepEqual(started, [['deaf', true]]);
  assert.deepEqual((await check(RESTART_AFTER + COMEBACK_WAIT)).lost, ['deaf']);
  assert.ok(read(web('resume-state.json')).deaf.lost_at);
  const last = readAudit(path.join(manifest.sites.deaf.dir, 'data', 'audit.jsonl'), { now: NOW }).at(-1);
  assert.deepEqual([last.call, last.result, last.reason], ['session-restart', 'not back', "Its session runs but hasn't launched its watcher."]);
  listening = true;
  await check(RESTART_AFTER + COMEBACK_WAIT + MIN);
  assert.deepEqual(readRestarts({ now: NOW }).map((e) => [e.board, e.outcome]), [['deaf', 'restarted'], ['deaf', 'not back']]);
});

test('a logged-out board starts nothing however many wakes queue, and a login resumes it with one prompt', async () => {
  const manifest = setup(['shop', 'deaf']);
  const started = [];
  let loggedOut = new Set(['shop', 'deaf']);
  const check = (ms) => checkSessions({
    manifest, now: new Date(T0 + ms), live: () => new Map([['s-deaf', { pid: 1, kind: 'bg', status: 'idle' }]]), listening: () => false,
    waits: () => [wait('intake')], start: async (route, o) => { started.push([route, o.deaf]); return { fresh: false }; }, held: async () => null,
    loggedOut, gateOf: () => /** @type {any} */ ({ state: 'normal' }),
  });
  for (const ms of [0, RESTART_AFTER, COMEBACK_WAIT, 60 * MIN, 90 * MIN]) await check(ms);
  assert.deepEqual(started, [], 'no wake queues a prompt while logged out');
  const held = readAudit(path.join(manifest.sites.shop.dir, 'data', 'audit.jsonl'), { now: NOW }).filter((e) => e.result === 'held');
  assert.deepEqual(held.map((e) => [e.call, e.reason]), [['session-start', 'Claude is logged out; the next login starts it.']], 'held once in the audit log');
  loggedOut = new Set(['login']);
  await check(91 * MIN);
  assert.deepEqual(started, [], 'a passed login expiry holds every board');
  loggedOut = new Set();
  await check(92 * MIN);
  await check(93 * MIN);
  assert.deepEqual(started, [['shop', false], ['deaf', true]], 'one start each after the login');
});

test('the check stops a listening orchestrator idle past its prompt cache, and the next wait starts it', async () => {
  const manifest = setup(['shop', 'busy']);
  const stopped = [];
  const started = [];
  let listening = true;
  let waits = [];
  const check = () => checkSessions({
    manifest, now: NOW, live: () => new Map([['s-shop', { status: 'idle' }], ['s-busy', { status: 'busy' }]]),
    listening: () => listening, waits: () => waits, lastTurn: () => T0 - 2 * CACHE_TTL,
    stop: async (b) => { stopped.push(b.route); }, start: async (route) => { started.push(route); return { fresh: true }; },
    gateOf: () => ({ state: 'normal' }),
  });
  assert.deepEqual((await check()).stopped, ['shop']);
  assert.deepEqual(started, []);
  const audit = readAudit(path.join(manifest.sites.shop.dir, 'data', 'audit.jsonl'), { now: NOW }).at(-1);
  assert.deepEqual([audit.call, audit.result, audit.reason], ['session-stop', 'stopped', 'Idle 120 minutes, its prompt cache lapsed; the next wait starts it fresh.']);
  listening = false;
  waits = [wait('reply')];
  const after = await checkSessions({ manifest, now: NOW, live: () => new Map(), listening: () => false, waits: () => waits, start: async (route) => { started.push(route); return { fresh: true }; }, gateOf: () => ({ state: 'normal' }) });
  assert.deepEqual(after.started, ['shop', 'busy']);
});

test("while ps can't answer, nothing starts or stops and the outage is kept; a start that couldn't tell is tried again", async () => {
  const manifest = setup(['unknown']);
  const outage = { unknown: { down_since: ago(MIN), mark: { 'data/events.jsonl': 0 } } };
  write(web('resume-state.json'), outage);
  const nobody = { start: async () => assert.fail('started'), stop: async () => assert.fail('stopped'), waits: () => [wait('intake')] };
  assert.deepEqual(await checkSessions({ manifest, live: () => null, listening: () => false, ...nobody }), { started: [], restarted: [], stopped: [], lost: [], failed: [] });
  assert.deepEqual(read(web('resume-state.json')), outage);
  const unknown = Object.assign(new Error('unknown'), { reason: 'unknown' });
  const tried = await checkSessions({ manifest, live: () => new Map(), listening: () => false, ...nobody, start: async () => { throw unknown; }, gateOf: () => ({ state: 'normal' }) });
  assert.equal(tried.failed.length, 1);
  assert.deepEqual([read(web('resume-state.json')).unknown.started_at, read(web('resume-state.json')).unknown.error], [undefined, undefined]);
});

test('outages are kept and started once for routes named after object properties', async () => {
  const routes = ['constructor', 'tostring', 'hasownproperty', 'valueof', 'toString', 'hasOwnProperty', 'valueOf', '__proto__'];
  const manifest = setup(routes);
  const started = [];
  const check = (ms, listening = false) => checkSessions({ manifest, now: new Date(T0 + ms), live: () => new Map(), listening: () => listening,
    waits: () => [wait('intake')], start: async (route) => { started.push(route); return {}; }, gateOf: () => ({ state: 'normal' }) });
  assert.deepEqual((await check(0)).started, routes);
  assert.deepEqual((await check(1000)).started, []);
  assert.deepEqual((await check(COMEBACK_WAIT)).lost, routes);
  await check(COMEBACK_WAIT + 1000, true);
  assert.deepEqual(read(web('resume-state.json')), {});
  clearOutage('__proto__');
});

test('while its usage is paused, a board starts only for a line its usage does not hold', async () => {
  const manifest = setup(['paused']);
  const file = path.join(manifest.sites.paused.dir, 'data', 'events.jsonl');
  write(path.join(manifest.sites.paused.dir, 'data', '.watch-cursor-s-paused.json'), { 'data/events.jsonl': 0 });
  const started = [];
  const check = (state = 'paused') => checkSessions({ manifest, now: NOW, live: () => new Map(), listening: () => false, waits: () => [wait('intake')],
    gateOf: () => ({ state }), start: async (route) => { started.push(route); return {}; }, push: async () => {} });
  for (const kind of ['github-change', 'check-github']) fs.appendFileSync(file, JSON.stringify({ kind, ts: NOW.toISOString() }) + '\n');
  fs.rmSync(web('resume-state.json'), { force: true });
  await check();
  assert.deepEqual(started, []);
  fs.appendFileSync(file, JSON.stringify({ kind: 'item-message', ts: NOW.toISOString() }) + '\n');
  fs.rmSync(web('resume-state.json'), { force: true });
  await check();
  assert.deepEqual(started, ['paused']);
});

// docs/adr/2026-12-22-1130-waking-up-is-the-phase-before-thinking.md
test("a wake is held by a pause only while the board is asleep and no message of the owner's is unheard, and by a logged-out Claude always", () => {
  const manifest = setup(['shop']);
  const file = path.join(manifest.sites.shop.dir, 'data', 'events.jsonl');
  write(path.join(manifest.sites.shop.dir, 'data', '.watch-cursor-s-shop.json'), { 'data/events.jsonl': 0 });
  const shop = boardAt(manifest.sites.shop.dir, manifest);
  const held = (listen, state, loggedOut = []) => wakeHeld(shop, listen, { gateOf: () => /** @type {any} */ ({ state }), loggedOut: new Set(loggedOut) });
  fs.appendFileSync(file, JSON.stringify({ kind: 'github-change', ts: NOW.toISOString() }) + '\n');
  assert.deepEqual([held('asleep', 'normal'), held('asleep', 'paused'), held('starting', 'paused'), held('listening', 'paused')], [false, true, false, false]);
  fs.appendFileSync(file, JSON.stringify({ kind: 'item-message', ts: NOW.toISOString() }) + '\n');
  assert.equal(held('asleep', 'paused'), false, "the owner's message lifts the pause");
  for (const listen of ['asleep', 'starting', 'listening']) {
    assert.deepEqual([held(listen, 'normal', ['shop']), held(listen, 'normal', ['login']), held(listen, 'normal', ['blog'])], [true, true, false], listen);
  }
});

// [A bell pushes one summary each time its task goes idle](../docs/adr/2026-12-23-1015-a-bell-pushes-one-summary-each-time-its-task-goes-idle.md)
test('an orchestrator is out past the usage line, logged out or when the hub cannot start it, never while only asleep or paused by hand', () => {
  const manifest = setup(['shop']);
  const shop = boardAt(manifest.sites.shop.dir, manifest);
  const out = ({ state = 'normal', manual = null, loggedOut = [], wake = {}, board = shop } = {}) =>
    orchestratorOut(board, { gate: { state, manual }, loggedOut: new Set(loggedOut), wakes: { shop: wake } });
  assert.deepEqual([out(), out({ state: 'going' }), out({ state: 'paused', manual: 'hub' }), out({ wake: { started_at: ago(MIN) } })], [false, false, false, false]);
  assert.deepEqual([out({ state: 'paused' }), out({ loggedOut: ['shop'] }), out({ loggedOut: ['login'] }), out({ wake: { lost_at: ago(MIN) } }), out({ wake: { error: 'no' } }),
    out({ board: { ...shop, owner: undefined } })], [true, true, true, true, true, true]);
});

test('a start resumes a recorded session whose last turn is inside the prompt cache, in its folder, and stops a deaf one first', async () => {
  setup(['shop']);
  const steps = [];
  let running = new Map([['s-shop', { pid: 1, sessionId: 's-shop', kind: 'bg', jobId: 's-shop' }]]);
  const r = await startOrchestrator('shop', {
    deaf: true, now: T0, lastTurn: () => T0 - 10 * MIN, live: () => running,
    stop: async (record, { cwd }) => { steps.push(['stop', record.sessionId, cwd]); running = new Map(); },
    run: async (argv, { cwd }) => {
      if (argv[0] === 'agents') return { status: 0, stdout: JSON.stringify([{ sessionId: 's-shop', kind: 'background' }]) };
      steps.push(['run', argv.slice(0, 3), cwd]);
      return { status: 0, stdout: '' };
    },
  });
  assert.deepEqual(steps, [['stop', 's-shop', home], ['run', ['--resume', 's-shop', '--bg'], home]]);
  assert.deepEqual([r.session, r.fresh], ['s-shop', false]);
  assert.equal(freshFor('shop', 's-shop'), false);
});

test('a start past the prompt cache, or for a board with no session yet, starts fresh in its folder, records the owner and its cursor mark, and names it for the brief', async () => {
  setup(['shop', 'new'], { owner: (route) => (route === 'new' ? null : { session: 's-shop', repo: home, label: 'Shop', since: ago(CACHE_TTL * 5) }) });
  const sessions = path.join(home, '.claude', 'sessions');
  const started = (id) => {
    write(path.join(sessions, `${id.length}.json`), { pid: 4242, sessionId: id, jobId: id.slice(0, 8) });
    return { status: 0, stdout: `backgrounded · ${id.slice(0, 8)} · name` };
  };
  const shopData = (file) => path.join(home, 'sites', 'shop', 'data', file);
  write(shopData('.watch-cursor-s-shop.json'), { 'data/events.jsonl': 7 });
  const argvs = [];
  // docs/adr/2026-12-09-0350-the-hub-joins-a-board-for-the-orchestrator-it-starts.md: at the spawn the board has no
  // session, so the new session's watcher never reads the old one as the owner, and the start mark is written.
  const atSpawn = [];
  const run = (id, route = 'shop') => async (argv, { cwd }) => {
    argvs.push([argv, cwd]);
    atSpawn.push({ owner: read(web('manifest.json')).sites[route].owner, mark: fs.existsSync(shopData('.watch-start.json')) ? read(shopData('.watch-start.json')) : null });
    return started(id);
  };
  const polled = [];
  const shop = await startOrchestrator('shop', { now: T0, lastTurn: () => T0 - CACHE_TTL - MIN, live: () => new Map(), run: run('aaaaaaaa-1111-4111-8111-111111111111'), mark: { 'data/events.jsonl': 5 }, poll: (route) => { polled.push(route); return new Promise(() => {}); } });
  assert.deepEqual([shop.session, shop.previous, shop.fresh], ['aaaaaaaa-1111-4111-8111-111111111111', 's-shop', true]);
  assert.equal(argvs[0][0][0], '--bg');
  assert.equal(argvs[0][1], home);
  assert.match(argvs[0][0].at(-1), /^\/kickflip board 'Shop'\nThe hub joined this board for you/);
  assert.deepEqual(atSpawn[0], { owner: { repo: home }, mark: { 'data/events.jsonl': 5 } }, "the old session's cursor wound back to the outage's mark");
  const owner = read(web('manifest.json')).sites.shop.owner;
  assert.deepEqual(owner, { since: owner.since, label: 'Shop', repo: home, session: shop.session });
  assert.notEqual(owner.since, ago(CACHE_TTL * 5), 'the new session is the owner since its start');
  assert.deepEqual(read(shopData(`.watch-cursor-${shop.session}.json`)), { 'data/events.jsonl': 5 }, 'the hub hands the mark to the new session when its watcher has not taken it');
  assert.equal(fs.existsSync(shopData('.watch-start.json')), false);
  const handshake = read(shopData('handshake.json'));
  assert.deepEqual([handshake.ping.session, handshake.ack], [shop.session, null], 'the hub sends the join handshake for the new session');
  assert.deepEqual(polled, ['shop'], 'and asks for a GitHub poll it does not wait on');
  assert.equal(freshFor('shop', shop.session), true);

  // A watcher that took the mark first keeps its own cursor.
  const watcherFirst = async (argv, { cwd }) => {
    const r = await run('cccccccc-3333-4333-8333-333333333333')(argv, { cwd });
    fs.renameSync(shopData('.watch-start.json'), shopData('.watch-cursor-cccccccc-3333-4333-8333-333333333333.json'));
    write(shopData('.watch-cursor-cccccccc-3333-4333-8333-333333333333.json'), { 'data/events.jsonl': 9 });
    return r;
  };
  const again = await startOrchestrator('shop', { now: T0, lastTurn: () => null, live: () => new Map(), run: watcherFirst, mark: { 'data/events.jsonl': 5 }, poll: async () => {} });
  assert.deepEqual(read(shopData(`.watch-cursor-${again.session}.json`)), { 'data/events.jsonl': 9 });

  const made = await startOrchestrator('new', { now: T0, live: () => new Map(), run: run('bbbbbbbb-2222-4222-8222-222222222222', 'new'), poll: async () => {} });
  assert.deepEqual([made.previous, made.fresh], [null, true]);
  const fresh = read(web('manifest.json')).sites.new.owner;
  assert.deepEqual([fresh.session, fresh.repo, fresh.label, typeof fresh.since], [made.session, home, 'New', 'string']);
  assert.equal(freshFor('new', made.session), true);
  await assert.rejects(startOrchestrator('gone', { live: () => new Map() }), { reason: 'none' });
});

// docs/adr/2026-12-09-0350-the-hub-joins-a-board-for-the-orchestrator-it-starts.md: a wait is what starts the session,
// so its first watcher prints the open waits, whatever its cursor says.
test('the wait that started a fresh session reaches it: its first watcher from the start mark prints the open waits at once', async () => {
  const manifest = setup(['shop'], { owner: () => ({ session: 's-shop', repo: home, label: 'Shop', since: ago(CACHE_TTL * 5) }) });
  const dir = manifest.sites.shop.dir;
  const intake = { key: 'shop/T-1', ref: 'T-1', title: 'Fix the header', kind: 'intake', since: ago(MIN), picked: null, next: 'Triage it' };
  write(path.join(dir, 'data', 'orchestrator-waits.json'), { waits: [intake] });
  // As the board server records it: the wait's opening goes to the waits records, before any session runs.
  write(path.join(dir, 'data', 'waits-history.jsonl'), `${JSON.stringify({ id: 'w1', ts: ago(MIN), kind: 'orchestrator-waits', data: { opened: [intake], again: [] } })}\n`);
  write(path.join(dir, 'data', '.watch-cursor-s-shop.json'), { 'data/events.jsonl': 0, 'data/waits-history.jsonl': 1 });
  const id = 'dddddddd-4444-4444-8444-444444444444';
  write(path.join(home, '.claude', 'sessions', 'start-flow.json'), { pid: 4242, sessionId: id, jobId: id.slice(0, 8) });
  const r = await checkSessions({
    manifest, now: NOW, live: () => new Map(), listening: () => false, lastTurn: () => null, gateOf: () => ({ state: 'open' }), push: async () => {},
    start: (route, options) => startOrchestrator(route, { ...options, now: T0, lastTurn: () => null, live: () => new Map(), run: async () => ({ status: 0, stdout: `backgrounded · ${id.slice(0, 8)} · Shop` }) }),
  });
  assert.deepEqual(r.started, ['shop']);
  const { watch } = await import('../bin/wait-events.mjs');
  const lines = [];
  let passes = 0;
  const code = await watch({ route: 'shop', session: id, sleep: async () => { passes += 1; }, sessionGone: () => (passes > 4 ? 'gone' : null), log: (l) => lines.push(l), pid: 900101, links: () => [] });
  assert.equal(code, 0);
  assert.ok(lines.some((l) => l.startsWith('waits intake T-1 shop/T-1 since ')), lines.join('\n'));
  // Once printed, a relaunch waits for the next event.
  passes = 0;
  const again = [];
  await watch({ route: 'shop', session: id, sleep: async () => { passes += 1; }, sessionGone: () => (passes > 4 ? 'gone' : null), log: (l) => again.push(l), pid: 900102, links: () => [] });
  assert.deepEqual(again, []);
});

// docs/adr/2026-12-18-1130-every-board-runs-in-the-background-the-hub-board-too.md
test("the hub board's fresh session starts in the background as any board's does, pointed to the hub session's doc", async () => {
  const manifest = setup(['orch'], { extra: { orch: { hub: true } } });
  write(path.join(manifest.sites.orch.dir, 'data', '.watch-cursor-s-orch.json'), { 'data/events.jsonl': 7 });
  const id = 'eeeeeeee-5555-4555-8555-555555555555';
  write(path.join(home, '.claude', 'sessions', 'hub-fresh.json'), { pid: 4242, sessionId: id, jobId: id.slice(0, 8) });
  const argvs = [];
  const r = await startOrchestrator('orch', { now: T0, lastTurn: () => null, live: () => new Map(), run: async (argv) => { argvs.push(argv); return { status: 0, stdout: `backgrounded · ${id.slice(0, 8)} · Orch` }; } });
  assert.equal(argvs.length, 1);
  assert.equal(argvs[0][0], '--bg');
  assert.match(argvs[0].at(-1), /^\/kickflip board 'Orch'\nThe hub joined this board for you[^\n]*\nYou are the hub session: read `.*hub-session\.md`\.$/);
  assert.deepEqual([r.session, r.previous, r.fresh, read(web('manifest.json')).sites.orch.owner.session], [id, 's-orch', true, id]);
  assert.deepEqual(read(path.join(manifest.sites.orch.dir, 'data', `.watch-cursor-${id}.json`)), { 'data/events.jsonl': 7 });
});

test("an upgrade moves the hub board's session from its terminal to the background once, under the same id, as soon as it is not busy", async () => {
  setup(['orch'], { extra: { orch: { hub: true } } });
  const m = read(web('manifest.json'));
  write(web('manifest.json'), { ...m, migrated: ['older'] });
  const migrated = () => read(web('manifest.json')).migrated;
  let running;
  const moves = [];
  const check = (more = {}) => checkSessions({ now: NOW, live: () => running, listening: () => true, lastTurn: () => null, move: async (route) => { moves.push(route); }, ...more });
  const inTerminal = (status) => new Map([['s-orch', { pid: 1, sessionId: 's-orch', kind: 'interactive', status }]]);

  running = inTerminal('busy');
  assert.deepEqual((await check()).restarted, []);
  assert.deepEqual([moves, migrated()], [[], ['older']], 'a busy session finishes its turn first');
  running = inTerminal('idle');
  assert.deepEqual((await check()).restarted, ['orch']);
  assert.deepEqual([moves, migrated()], [['orch'], ['older', 'hub-board-background']]);
  assert.deepEqual((await check()).restarted, [], 'once');
  assert.equal(moves.length, 1);

  write(web('manifest.json'), { ...m, migrated: ['older'] });
  assert.deepEqual((await check({ move: async () => { throw new Error('claude stop failed'); } })).failed, ['orch: could not move its session to the background (claude stop failed)']);
  write(web('manifest.json'), { ...m, migrated: ['older'] });
  running = new Map([['s-orch', { pid: 1, sessionId: 's-orch', kind: 'bg', status: 'idle' }]]);
  assert.deepEqual((await check()).restarted, [], 'one already in the background stays');
  assert.deepEqual([moves.length, migrated()], [1, ['older', 'hub-board-background']]);
});

test("the move stops the hub board's session in its terminal and resumes it with --bg", async (t) => {
  setup(['orch'], { extra: { orch: { hub: true } } });
  write(web('manifest.json'), { ...read(web('manifest.json')), migrated: ['older'] });
  const id = 'ffffffff-6666-4666-8666-666666666666';
  const m = read(web('manifest.json'));
  m.sites.orch.owner.session = id;
  write(web('manifest.json'), m);
  const log = path.join(home, 'move.jsonl');
  const claude = path.join(home, 'move-claude');
  write(claude, `#!${process.execPath}
const argv = process.argv.slice(2);
require('node:fs').appendFileSync(${JSON.stringify(log)}, JSON.stringify(argv.slice(0, 3)) + '\\n');
console.log(argv[0] === 'agents' ? '[]' : 'backgrounded · ${id.slice(0, 8)} · Orch');
`);
  fs.chmodSync(claude, 0o755);
  const was = process.env.KICKFLIP_CLAUDE;
  process.env.KICKFLIP_CLAUDE = claude;
  const { spawn } = await import('node:child_process');
  const { processStarts } = await import('./live.mjs');
  // It runs until it is stopped, since its input stays open.
  const terminal = spawn('cat', { stdio: ['pipe', 'ignore', 'ignore'] });
  t.after(() => { terminal.kill(); if (was === undefined) delete process.env.KICKFLIP_CLAUDE; else process.env.KICKFLIP_CLAUDE = was; });
  const started = processStarts([terminal.pid]).get(terminal.pid);
  const record = { pid: terminal.pid, sessionId: id, kind: 'interactive', status: 'idle', procStart: new Date(started).toUTCString().replace(/^(\w+), (\d+) (\w+) (\d+) (\S+) GMT$/, '$1 $3 $2 $5 $4') };
  const ended = new Promise((resolve) => { terminal.on('exit', (code, signal) => resolve(signal)); });
  const live = () => (terminal.exitCode === null && terminal.signalCode === null ? new Map([[id, record]]) : new Map());
  const r = await checkSessions({ now: NOW, live, listening: () => true, lastTurn: () => null });
  assert.deepEqual([r.restarted, r.failed, await ended], [['orch'], [], 'SIGTERM']);
  assert.deepEqual(fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)), [['agents', '--json', '--all'], ['--resume', id, '--bg']]);
  assert.equal(read(web('manifest.json')).sites.orch.owner.session, id);
});

test("a session's last turn is its transcript's last write, under its folder's name in Claude Code's projects", async () => {
  const { lastTurn } = await import('./session-activity.mjs');
  const folder = path.join(home, 'my.repo');
  fs.mkdirSync(folder, { recursive: true });
  const file = path.join(home, '.claude', 'projects', folder.replace(/[^a-zA-Z0-9]/g, '-'), 'abc-1.jsonl');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '{}\n');
  fs.utimesSync(file, NOW, NOW);
  assert.equal(lastTurn(folder, 'abc-1', { home }), NOW.getTime());
  assert.equal(lastTurn(folder, 'missing', { home }), null);
  assert.equal(lastTurn(folder, '../x', { home }), null);
});
