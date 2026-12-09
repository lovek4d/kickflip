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
  checkSessions, orchestratorStep, idleStopDue, needsOrchestrator, startOrchestrator, clearOutage, hubArgv, freshFor,
  CACHE_TTL, COMEBACK_WAIT, RESTART_AFTER,
} = await import('./sessions.mjs');
const { readRestarts, autoRestartsFile } = await import('./auto-restarts.mjs');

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

test('a wait needs the orchestrator unless it is limbo or in another hand', () => {
  assert.equal(needsOrchestrator(wait('intake')), true);
  assert.equal(needsOrchestrator(wait('brief', ago(0), { owed: ago(0) })), true);
  assert.equal(needsOrchestrator(wait('limbo')), false, 'the backlog never starts one');
  assert.equal(needsOrchestrator(wait('checking', ago(0), { owed: null })), false, 'a lander is landing it');
});

test('a board with nothing waiting and no session running stays without an orchestrator, and ends any outage it had', async () => {
  const step = (entry, more = {}) => orchestratorStep(entry, { listening: false, live: false, waiting: false, counts: { 'data/events.jsonl': 0 }, now: T0, ...more });
  assert.deepEqual(await step(undefined), { action: 'none', entry: null });
  assert.deepEqual(await step({ down_since: ago(MIN), started_at: ago(MIN), error: 'claude --bg failed', pushed_at: ago(0) }), { action: 'none', entry: null });
});

test('a wait starts a board none listens on at once, once per outage, and one that does not come back pushes once', async () => {
  const counts = { 'data/events.jsonl': 3 };
  const step = (entry, ms, more = {}) => orchestratorStep(entry, { listening: false, live: false, waiting: true, counts, now: T0 + ms, ...more });
  const first = await step(undefined, 0);
  assert.deepEqual([first.action, first.deaf, first.entry], ['start', false, { down_since: NOW.toISOString(), mark: counts, started_at: NOW.toISOString() }]);
  assert.equal((await step(first.entry, MIN)).action, 'none', 'one start per outage');
  const late = await step(first.entry, COMEBACK_WAIT);
  assert.deepEqual([late.action, late.entry.pushed_at], ['push', new Date(T0 + COMEBACK_WAIT).toISOString()]);
  assert.equal((await step(late.entry, COMEBACK_WAIT + MIN)).action, 'none', 'one push');
  assert.equal((await step({ ...first.entry, error: 'no folder' }, 15_000)).action, 'push', 'a failed start pushes at once');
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

test('a session that ran deaf and stopped after its failed start pushed starts a new outage, and one still waiting to come back keeps its record', async () => {
  const step = (entry, more = {}) => orchestratorStep(entry, { listening: false, live: false, waiting: true, counts: { 'data/events.jsonl': 1 }, now: T0, ...more });
  const failed = { down_since: ago(10 * MIN), deaf_since: ago(10 * MIN), started_at: ago(8 * MIN), restarted: true, error: 'claude stop failed', pushed_at: ago(8 * MIN) };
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
    push: async () => {}, gateOf: () => ({ state: 'normal' }),
  });
  const out = await check();
  assert.deepEqual(out, { started: ['shop', 'fresh'], restarted: [], stopped: [], pushed: [], failed: ['broken: could not start its orchestrator (claude --bg failed (1): no auth)'] });
  assert.deepEqual(started.map(([route, o]) => [route, o.deaf, o.mark]), ['shop', 'fresh', 'broken'].map((route) => [route, false, { 'data/events.jsonl': 0, 'data/waits-history.jsonl': 0 }]));
  const audited = (route) => readAudit(path.join(manifest.sites[route].dir, 'data', 'audit.jsonl'), { now: NOW }).map((e) => [e.call, e.result, e.reason]);
  assert.deepEqual(audited('shop'), [['session-start', 'resumed', 'A wait needed the orchestrator while none listened.']]);
  assert.deepEqual(audited('fresh'), [['session-start', 'started fresh', 'A wait needed the orchestrator while none listened.']]);
  assert.match(audited('broken')[0][2], /no auth$/);
  assert.equal(read(web('resume-state.json')).idle, undefined, 'a board with only limbo has no outage');
  assert.equal((await check(MIN)).started.length, 0, 'one start per outage');
});

test("the check stops a running deaf session through the start, logs it to auto-restarts.jsonl, and pushes when it doesn't come back", async () => {
  const manifest = setup(['deaf']);
  fs.rmSync(path.dirname(autoRestartsFile()), { recursive: true, force: true });
  const started = [];
  const pushed = [];
  let listening = false;
  const check = (ms) => checkSessions({
    manifest, now: new Date(T0 + ms), live: () => new Map([['s-deaf', { pid: 1, kind: 'bg', status: 'idle' }]]), listening: () => listening,
    waits: () => [wait('intake')], start: async (route, o) => { started.push([route, o.deaf]); return { fresh: false }; },
    held: async () => null, push: async (msg) => { pushed.push([msg.title, msg.body]); }, gateOf: () => ({ state: 'normal' }),
  });
  await check(0);
  assert.deepEqual((await check(RESTART_AFTER)).restarted, ['deaf']);
  assert.deepEqual(started, [['deaf', true]]);
  await check(RESTART_AFTER + COMEBACK_WAIT);
  assert.deepEqual(pushed, [["Deaf's orchestrator didn't come back", "The hub restarted it because it wasn't listening, and it still isn't."]]);
  listening = true;
  await check(RESTART_AFTER + COMEBACK_WAIT + MIN);
  assert.deepEqual(readRestarts({ now: NOW }).map((e) => [e.board, e.outcome]), [['deaf', 'restarted'], ['deaf', 'not back']]);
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
    push: async () => {}, gateOf: () => ({ state: 'normal' }),
  });
  assert.deepEqual((await check()).stopped, ['shop']);
  assert.deepEqual(started, []);
  const audit = readAudit(path.join(manifest.sites.shop.dir, 'data', 'audit.jsonl'), { now: NOW }).at(-1);
  assert.deepEqual([audit.call, audit.result, audit.reason], ['session-stop', 'stopped', 'Idle 120 minutes, its prompt cache lapsed; the next wait starts it fresh.']);
  listening = false;
  waits = [wait('reply')];
  const after = await checkSessions({ manifest, now: NOW, live: () => new Map(), listening: () => false, waits: () => waits, start: async (route) => { started.push(route); return { fresh: true }; }, push: async () => {}, gateOf: () => ({ state: 'normal' }) });
  assert.deepEqual(after.started, ['shop', 'busy']);
});

test("while ps can't answer, nothing starts, stops or pushes and the outage is kept; a start that couldn't tell is tried again", async () => {
  const manifest = setup(['unknown']);
  const outage = { unknown: { down_since: ago(MIN), mark: { 'data/events.jsonl': 0 } } };
  write(web('resume-state.json'), outage);
  const nobody = { start: async () => assert.fail('started'), stop: async () => assert.fail('stopped'), push: async () => assert.fail('pushed'), waits: () => [wait('intake')] };
  assert.deepEqual(await checkSessions({ manifest, live: () => null, listening: () => false, ...nobody }), { started: [], restarted: [], stopped: [], pushed: [], failed: [] });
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
    waits: () => [wait('intake')], start: async (route) => { started.push(route); return {}; }, push: async () => {}, gateOf: () => ({ state: 'normal' }) });
  assert.deepEqual((await check(0)).started, routes);
  assert.deepEqual((await check(1000)).started, []);
  assert.deepEqual((await check(COMEBACK_WAIT)).pushed, routes);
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
  write(path.join(home, 'sites', 'shop', 'data', '.watch-cursor-s-shop.json'), { 'data/events.jsonl': 7 });
  const argvs = [];
  const run = (id) => async (argv, { cwd }) => { argvs.push([argv, cwd]); return started(id); };
  const shop = await startOrchestrator('shop', { now: T0, lastTurn: () => T0 - CACHE_TTL - MIN, live: () => new Map(), run: run('aaaaaaaa-1111-4111-8111-111111111111'), mark: { 'data/events.jsonl': 5 } });
  assert.deepEqual([shop.session, shop.previous, shop.fresh], ['aaaaaaaa-1111-4111-8111-111111111111', 's-shop', true]);
  assert.equal(argvs[0][0][0], '--bg');
  assert.equal(argvs[0][1], home);
  const owner = read(web('manifest.json')).sites.shop.owner;
  assert.deepEqual(owner, { session: shop.session, repo: home, label: 'Shop', since: ago(CACHE_TTL * 5) });
  assert.deepEqual(read(path.join(home, 'sites', 'shop', 'data', `.watch-cursor-${shop.session}.json`)), { 'data/events.jsonl': 5 });
  assert.equal(freshFor('shop', shop.session), true);

  const made = await startOrchestrator('new', { now: T0, live: () => new Map(), run: run('bbbbbbbb-2222-4222-8222-222222222222') });
  assert.deepEqual([made.previous, made.fresh], [null, true]);
  const fresh = read(web('manifest.json')).sites.new.owner;
  assert.deepEqual([fresh.session, fresh.repo, fresh.label, typeof fresh.since], [made.session, home, 'New', 'string']);
  assert.equal(freshFor('new', made.session), true);
  await assert.rejects(startOrchestrator('gone', { live: () => new Map() }), { reason: 'none' });
});

test("the hub board's fresh session starts under the id the owner moves to, and joins without --hub", () => {
  const argv = hubArgv({ route: 'orch', title: 'Orch', id: 'u-1', fresh: true });
  assert.deepEqual(argv.slice(0, 2), ['--session-id', 'u-1']);
  assert.ok(!argv.includes('--resume'));
  assert.match(argv.at(-1), /^\/kickflip board 'Orch'\n/);
});

test("the hub board's fresh start waits out its tmux session, moves the owner and its watcher cursor to the new id, and moves them back when tmux refuses", async () => {
  const manifest = setup(['orch'], { extra: { orch: { hub: true } } });
  write(path.join(manifest.sites.orch.dir, 'data', '.watch-cursor-s-orch.json'), { 'data/events.jsonl': 7 });
  const attempt = async (newStatus) => {
    const steps = [];
    let open = true;
    const tmux = (argv) => {
      steps.push(argv[0] === 'new-session' ? argv.slice(argv.indexOf('--session-id'), argv.indexOf('--session-id') + 2) : argv[0]);
      if (argv[0] === 'has-session') { const was = open; open = false; return { status: was ? 0 : 1, stdout: '', stderr: '' }; }
      return { status: argv[0] === 'new-session' ? newStatus : 0, stdout: '', stderr: newStatus ? 'no server' : '' };
    };
    const owner = () => read(web('manifest.json')).sites.orch.owner.session;
    try {
      const r = await startOrchestrator('orch', { now: T0, lastTurn: () => null, live: () => new Map(), tmux, sleep: async () => {}, limit: 5, id: 'u-new' });
      return { steps, r, owner: owner() };
    } catch (e) { return { steps, error: e.message, owner: owner() }; }
  };
  const ok = await attempt(0);
  assert.deepEqual(ok.steps, ['has-session', 'has-session', ['--session-id', 'u-new']]);
  assert.deepEqual([ok.r.session, ok.r.previous, ok.r.fresh, ok.owner], ['u-new', 's-orch', true, 'u-new']);
  assert.deepEqual(read(path.join(manifest.sites.orch.dir, 'data', '.watch-cursor-u-new.json')), { 'data/events.jsonl': 7 });

  const m = read(web('manifest.json'));
  m.sites.orch.owner.session = 's-orch';
  write(web('manifest.json'), m);
  const refused = await attempt(1);
  assert.match(refused.error, /tmux new-session failed/);
  assert.equal(refused.owner, 's-orch');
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
