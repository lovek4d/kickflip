// [One launch attempt decides what a start that didn't launch leaves](../docs/adr/2026-12-23-1636-one-launch-attempt-decides-what-a-start-that-didnt-launch-leaves.md)
// Every kind of launch the board makes but a land, against everything a try at one can come to: no launch is made twice
// and none that is still due is lost.
import { home } from '../shared/scratch-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import * as runs from './runs.mjs';
import { attemptLaunch } from './launch-attempt.mjs';
import { BoardError } from './checks.mjs';
import { buildBoard, launchesDue } from './domain.mjs';
import { requestHelper } from './helpers.mjs';
import { outsideData, readSnapshot } from './snapshot.mjs';
import { threadFile } from './store.mjs';
import { sureRead } from '../shared/sure-read.mjs';

const KEY = 't/A1';
const AT = '2026-12-01T10:00:00.000Z';
const LATER = '2026-12-01T10:30:00.000Z';
const GONE = 2 ** 22 + 12345;
const HEAD = 'a'.repeat(40);
const brief = (kind) => ({ kind, at: AT, brief: { text: `Do the ${kind}.`, at: AT } });
const ran = { session: { id: 's0', pid: GONE, log: 'x.log', at: AT } };
const building = { lane: 'progress', phase: 'building', lane_at: AT, go_ahead: { by: 'tap', at: AT } };
const entry = { kind: 'claude', bumped: false, builds: true, key: KEY, pr: 5, branch: 'A1' };

// Each kind of launch as the board finds it due: the task, its run's record over a build's, the data files, what else
// sets it up (ask), a due entry GitHub's checks would give (due, once its file keeps none), the start that isn't a pass
// (start), its agent, and the line it leaves when it can't launch. retried: that failure is tried again, not given up.
// minute: the minute's relaunches make it, not a launch pass.
/** @type {Record<string, {item: any, record?: any, files?: any, ask?: (site: string) => any, due?: {file: string, entry: any}, start?: string, agent?: string, line: string, retried?: boolean, minute?: boolean}>} */
const KINDS = {
  'a planner': { item: { lane: 'todo', phase: 'discussing', briefs: [brief('grill')] }, line: 'planner-failed' },
  'a queued planner': { item: { lane: 'todo', phase: 'discussing', briefs: [brief('grill')] }, files: { 'queued-planners.json': { [`${KEY}#grill`]: { kind: 'grill' } } }, line: 'planner-failed' },
  'a stopped planner': { item: { lane: 'todo', phase: 'discussing' }, record: { kind: 'grill', done: LATER, brief: brief('grill'), worktree: undefined, ...ran, pause: { cause: 'held', at: LATER, paused: LATER } }, line: 'planner-failed' },
  'an agent beside the work': { item: { lane: 'todo', phase: 'discussing', briefs: [brief('reader')] }, agent: `reader-${Date.parse(AT)}`, line: 'planner-failed' },
  'a helper': { item: { lane: 'todo', phase: 'discussing' }, ask: (site) => requestHelper(site, KEY, { name: 'scan', task: 'Scan the files.' }), agent: 'scan', line: 'helper-failed' },
  'a planner opened and never launched': { item: { lane: 'todo', phase: 'discussing' }, record: { label: 'Builder', kind: 'grill', dispatched: 'hub', brief: brief('grill'), worktree: undefined }, line: 'planner-failed' },
  'a build': { item: building, start: 'build', line: 'build-refused' },
  'a fix run': { item: { prs: [{ number: 5 }] }, record: { done: LATER }, due: { file: 'fixes.json', entry: { ...entry, run: 'fix', failing: ['unit'], fix: `${HEAD}:unit`, ran: { head: HEAD, base: 'b1' } } }, line: 'build-refused' },
  'a rebase run': { item: { prs: [{ number: 5 }] }, record: { done: LATER, ...ran }, due: { file: 'rebases.json', entry: { ...entry, run: 'rebase', base: 'main', conflict: `${HEAD}@main` } }, line: 'rebase-launch-failed' },
  'a rebase run whose process died': { item: { prs: [{ number: 5 }], rebase_run: { pr: 5, base: 'main', conflict: `${HEAD}@main`, at: AT } }, record: { label: 'Rebase', ...ran }, files: { 'rebases.json': { [KEY]: { conflict: `${HEAD}@main`, at: AT, pid: GONE } } }, line: 'rebase-launch-failed' },
  'a paused build': { item: building, record: { ...ran, pause: { cause: 'blocked', words: 'blocked by ENG-1', at: AT, paused: AT } }, line: 'resume-failed', retried: true },
  'a build marked to rerun': { item: building, record: { ...ran, done: LATER, handed_back: LATER, rerun: { at: LATER, from: 'orchestrator', text: 'Fix it' }, news: [{ at: LATER, from: 'orchestrator', text: 'Fix it' }] }, line: 'resume-failed', retried: true },
  'a build whose process died': { item: building, record: ran, files: { 'headless-builders.json': { [KEY]: { kind: 'claude', model: 'opus', pid: GONE, log: 'x.log', relaunched: false } } }, line: 'relaunch-failed', retried: true, minute: true },
  'a task nothing builds': { item: building, line: 'build-refused', minute: true },
};

const readJSON = (file, none) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return none; throw e; } };
const write = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(value)); };

// A board whose one task has the kind of launch due. check(launch, opened) is what the server runs each minute, its launch
// passes and its relaunches, a minute after the last; opened() runs as each launch's run has opened. → {refused, held}
/** @param {any} t @param {any} kind */
async function board(t, { item, record, files = {}, ask, due, start }) {
  for (const name of fs.readdirSync(home)) fs.rmSync(path.join(home, name), { recursive: true, force: true });
  const site = path.join(home, 'site');
  const repo = path.join(home, 'repo');
  const data = (...p) => path.join(site, 'data', ...p);
  fs.mkdirSync(repo);
  const git = (...args) => execFileSync('git', ['-C', repo, ...args]);
  git('init', '--quiet', '-b', 'main');
  git('-c', 'user.name=Test', '-c', 'user.email=t@example.com', 'commit', '--quiet', '--allow-empty', '-m', 'base');
  write(path.join(home, '.claude', 'kickflip', 'manifest.json'), { sites: { shop: { dir: site, port: 1, cmd: ['node', '/x/board/server.mjs'], branch: 'main', owner: { repo } } } });
  write(path.join(site, 'board.json'), { title: 'Shop', items: 'data/items.json', slug: 't' });
  write(data('items.json'), { items: [{ id: 'A1', title: 'feat: one', ...item }] });
  fs.mkdirSync(data('agents'));
  if (record) write(data('agents', 'A1.json'), { label: 'Builder', kind: 'claude', model: 'opus', started: AT, worktree: { path: repo, branch: 'main', repo }, ...record });
  for (const [name, value] of Object.entries(files)) write(data(name), value);
  await ask?.(site);
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });

  const launched = [];
  const launch = async ({ log, prompt, onSpawn }) => {
    launched.push(prompt);
    onSpawn(process.pid);
    return { pid: process.pid, sessionId: `s${launched.length}`, log };
  };
  const built = async () => buildBoard(await readSnapshot(site, await outsideData(site), { items: true })).items;
  let begun = false;
  const check = async (by = launch, opened = () => {}) => {
    t.mock.timers.tick(61_000);
    const io = { launch: by, stale: opened };
    if (start && !begun) {
      begun = true;
      await sureRead('it waits', () => runs.start(site, KEY, start, io));
      return { refused: true };
    }
    const items = await built();
    const listed = launchesDue(items, await runs.launchState(site));
    if (due && !readJSON(data(due.file), {})[KEY]) listed.push(due.entry);
    const pass = await sureRead('it waits', () => runs.tick(site, items, io, listed));
    await sureRead('it waits', () => runs.revive(site, built, io));
    return pass;
  };
  const records = () => fs.readdirSync(data('agents')).filter((n) => n.endsWith('.json') && !n.includes('@past-')).map((n) => data('agents', n));
  return {
    site, data, launched, launch, check, records,
    // On the whole snapshot, which alone holds the tracked builds.
    waits: async () => buildBoard(await readSnapshot(site, await outsideData(site))).items.find((i) => i.key === KEY).waits,
    open: () => records().filter((f) => { const r = readJSON(f); return r.started && !r.done; }),
    faults: () => (fs.existsSync(threadFile(site, KEY)) ? fs.readFileSync(threadFile(site, KEY), 'utf8').trim().split('\n').map((l) => JSON.parse(l).line).filter((l) => /-failed$|-refused$/.test(l)) : []),
  };
}
const fails = (error) => async () => { throw error; };
const emfile = () => Object.assign(new Error('EMFILE: too many open files'), { code: 'EMFILE', syscall: 'open' });

for (const [name, kind] of Object.entries(KINDS)) {
  // Two more checks: the first launches what is still due, and the second finds it running.
  const launchesOnce = async (b, why) => {
    await b.check();
    assert.equal(b.launched.length, 1, `${why}: the next check launches it`);
    await b.check();
    assert.deepEqual([b.launched.length, b.faults()], [1, []], `${why}: once, with no fault on the task`);
  };

  test(`${name} launches once`, async (t) => {
    const b = await board(t, kind);
    await launchesOnce(b, 'nothing in its way');
  });

  test(`${name} whose launch claim another process holds stays due`, async (t) => {
    const b = await board(t, kind);
    const claim = b.data('launches', encodeURIComponent(`${KEY}~${kind.agent ?? 'main'}`));
    write(claim, { owner: process.pid, pid: process.pid });
    const { refused } = await b.check();
    assert.equal(refused, !kind.minute, "a pass brings in the minute's check, which the relaunches are in already");
    await b.check();
    assert.deepEqual([b.launched.length, b.faults()], [0, []]);
    fs.rmSync(claim);
    await launchesOnce(b, 'claim free');
  });

  test(`${name} whose launch a failed read stopped stays due, saying nothing`, async (t) => {
    const b = await board(t, kind);
    await b.check(fails(emfile()));
    await b.check(fails(emfile()));
    assert.deepEqual([b.launched.length, b.faults()], [0, []]);
    await launchesOnce(b, 'files readable');
  });

  test(`${name} that a hold stops as its run opens launches once the hold lifts`, async (t) => {
    const b = await board(t, kind);
    const settings = path.join(home, '.claude', 'kickflip', 'settings.json');
    const pause = () => { if (b.open().length) write(settings, { paused_until: 'forever' }); };
    await b.check(b.launch, pause);
    await b.check(b.launch, pause);
    assert.deepEqual([b.launched.length, b.faults()], [0, []]);
    write(settings, {});
    await launchesOnce(b, 'hold lifted');
  });

  // [A busy host holds only builder agents and heavy work](../docs/adr/2026-12-29-0510-a-busy-host-holds-only-builder-agents-and-heavy-work.md)
  const builds = !/planner|beside/.test(name);
  test(`${name} on a bumped task ${builds ? 'waits for a busy host, then launches' : 'launches on a busy host'}`, async (t) => {
    const b = await board(t, kind);
    const machine = path.join(home, '.claude', 'kickflip', 'machine-state.json');
    write(b.data('events.jsonl'), { id: 'cb', ts: AT, kind: 'card-bump', data: { key: KEY } });
    write(machine, { state: 'busy', reason: 'load high' });
    await b.check();
    await b.check();
    assert.deepEqual([b.launched.length, b.faults()], [builds ? 0 : 1, []]);
    fs.rmSync(machine);
    await b.check();
    await b.check();
    assert.deepEqual([b.launched.length, b.faults()], [1, []], 'once, when the host eased if not before');
  });

  // [Force run runs one task past every hold but the limit itself](../docs/adr/2026-12-29-1400-force-run-runs-one-task-past-every-hold-but-the-limit.md)
  test(`${name} on a forced task launches past a pause and a busy host, and waits only for Claude's limit`, async (t) => {
    const b = await board(t, { ...kind, item: { ...kind.item, force_run: AT }, ...(kind.due ? { due: { ...kind.due, entry: { ...kind.due.entry, forced: true } } } : {}) });
    const file = (f) => path.join(home, '.claude', 'kickflip', f);
    const resets_at = new Date(Date.now() + 3600_000).toISOString();
    write(file('settings.json'), { paused_until: 'forever' });
    write(file('machine-state.json'), { state: 'busy', reason: 'load high' });
    write(file('usage.json'), { claude: { at: new Date().toISOString(), five_hour: { used_percentage: 100, resets_at } } });
    await b.check();
    await b.check();
    assert.equal(b.launched.length, 0, 'at the limit');
    fs.rmSync(file('usage.json'));
    await b.check();
    await b.check();
    assert.equal(b.launched.length, 1, 'paused and busy');
  });

  test(`${name} stopped as its run opens launches nothing, then or later`, async (t) => {
    const b = await board(t, kind);
    const stop = () => { for (const f of b.open()) write(f, { ...readJSON(f), stopped: { run: 'build', at: new Date().toISOString() } }); };
    await b.check(b.launch, stop);
    if (!b.launched.length) stop();
    await b.check();
    await b.check();
    assert.deepEqual([b.launched.length, b.faults()], [0, []]);
  });

  test(`${name} whose agent runs though a step after its spawn failed is launched no second time`, async (t) => {
    const b = await board(t, kind);
    await b.check(async (args) => {
      await b.launch(args);
      while (!b.records().some((f) => readJSON(f).session?.pid === process.pid)) await new Promise((r) => setImmediate(r));
      throw new Error('the skills list is locked');
    });
    await b.check();
    await b.check();
    assert.deepEqual([b.launched.length, b.faults(), b.open().length], [1, [], 1]);
  });

  test(`${name} that can't launch ${kind.retried ? 'says so once and is tried again' : 'is given up, with its line'}`, async (t) => {
    const b = await board(t, kind);
    const missing = fails(Object.assign(new Error('spawn claude ENOENT'), { code: 'ENOENT' }));
    await b.check(missing);
    await b.check(missing);
    // What is tried again keeps its failure, which waits on the orchestrator at once; a launch drops it.
    const failures = async () => (await b.waits()).filter((w) => w.kind === 'resuming' && w.owed).map((w) => w.since);
    const first = await failures();    assert.equal(first.length, kind.retried ? 1 : 0);
    await b.check(missing);
    assert.deepEqual(b.faults(), [kind.line]);
    assert.deepEqual(await failures(), first, 'one wait, however often it fails');
    await b.check();
    assert.deepEqual(await failures(), []);
    await b.check();
    assert.deepEqual([b.launched.length, b.faults()], [kind.retried ? 1 : 0, [kind.line]]);
  });
}

// [A held start is no refusal in any lane](../docs/adr/2026-12-30-2204-a-held-start-is-no-refusal-in-any-lane.md)
// The record a Block during a land leaves: closed and marked, for the Unblock to restart.
const stopped = { ...ran, done: LATER, hold_stopped: true };
const inSettings = (file, value) => () => write(path.join(home, '.claude', 'kickflip', file), value);
/** @type {Record<string, [() => void, () => void, RegExp]>} */
const HOLDS = {
  'a busy host': [inSettings('machine-state.json', { state: 'busy', reason: 'load high' }), inSettings('machine-state.json', { state: 'normal' }), /^Start paused: .*host is busy/],
  'a pause': [inSettings('settings.json', { paused_until: 'forever' }), inSettings('settings.json', {}), /^Start paused: .*paused the hub/],
};
const unblock = (b) => runs.resume(b.site, KEY, { launch: b.launch, stale: () => {} });
const said = () => fs.readFileSync(threadFile(path.join(home, 'site'), KEY), 'utf8').trim().split('\n').map((l) => JSON.parse(l));

for (const [hold, [begin, lift, words]] of Object.entries(HOLDS)) {
  // One with a PR owes no Next, so only the block's mark tells the restart to find it.
  for (const [task, item] of [['a task', building], ['a task with a PR', { ...building, prs: [{ number: 5 }] }]]) {
    test(`an Unblock on ${task} In Progress under ${hold} says it waits, and starts it once that lifts`, async (t) => {
      const b = await board(t, { item, record: stopped });
      begin();
      assert.equal((await unblock(b)).held, true);
      await b.check();
      await b.check();
      assert.deepEqual([b.launched.length, b.faults()], [0, []]);
      assert.match(said().at(-1).text, words);
      assert.deepEqual((await b.waits()).filter((w) => w.owed || w.free), [], 'no one is waited on');
      lift();
      await b.check();
      await b.check();
      assert.deepEqual([b.launched.length, b.faults()], [1, []]);
    });
  }
}

test('a build a block stopped is not restarted beside a run still open on its task', async (t) => {
  const b = await board(t, { item: { ...building, prs: [{ number: 5 }] }, record: stopped });
  const restarts = async () => launchesDue(buildBoard(await readSnapshot(b.site, await outsideData(b.site), { items: true })).items, await runs.launchState(b.site)).filter((d) => d.run === 'restart').length;
  assert.equal(await restarts(), 1);
  write(b.data('agents', 'A1@lander.json'), { label: 'Lander', kind: 'claude', started: LATER, ...ran });
  assert.equal(await restarts(), 0);
});

test("an Unblock whose start is refused for another reason still reads Couldn't start", async (t) => {
  const b = await board(t, { item: { ...building, go_ahead: undefined }, record: stopped });
  assert.equal((await unblock(b)).held, false);
  assert.deepEqual(b.faults(), ['build-refused']);
  assert.match(said().at(-1).text, /^Couldn't start: /);
});

test('a helper a busy host holds keeps back no planner that was opened with it', async (t) => {
  const b = await board(t, KINDS['a planner opened and never launched']);
  write(path.join(home, '.claude', 'kickflip', 'machine-state.json'), { state: 'busy', reason: 'load high' });
  const due = { run: 'unlaunched', key: KEY, kind: 'claude', bumped: false };
  const pass = await sureRead('it waits', () => runs.tick(b.site, [], { launch: b.launch, stale: () => {} }, [{ ...due, name: 'scan', builds: true }, { ...due, name: 'main', builds: false }]));
  assert.deepEqual([b.launched.length, pass.held], [1, true]);
  assert.match(b.launched[0], /Do the grill\./);
});

// attemptLaunch on a run that opens as open says, launching nothing real. → what the try left
async function attempted(t, open, run = {}) {
  const b = await board(t, { item: building });
  const [log, left] = [[], []];
  const pass = { held: false, refused: false };
  const kind = (name) => (...of) => { left.push([name, ...of.filter((v) => typeof v === 'string')]); };
  await attemptLaunch(b.site, { key: KEY, entry: { call: 'test', reason: 'It is due.' }, open, launch: async () => assert.fail('nothing launches'), due: kind('due'), refused: kind('refused'), failed: kind('failed'), ...run }, { stale: () => {}, log: (e) => log.push(e.result) }, pass);
  return { left, log, pass };
}

test('a start that refuses is given up with its line; one a hold refused stays due', async (t) => {
  assert.deepEqual(await attempted(t, fails(new BoardError('no worktree'))), { left: [['refused']], log: ['refused'], pass: { held: false, refused: false } });
  t.mock.timers.reset();
  assert.deepEqual(await attempted(t, fails(Object.assign(new BoardError('the host is busy'), { hold: 'busy' }))), { left: [['due', 'held']], log: ['held'], pass: { held: true, refused: false } });
});

test("a start that fails in a way it doesn't know goes to the server's log and stays due, and the pass goes on", async (t) => {
  const { mock } = t.mock.method(console, 'error', () => {});
  assert.deepEqual(await attempted(t, fails(new TypeError('x is undefined'))), { left: [['due', 'unread']], log: ['failed'], pass: { held: false, refused: true } });
  assert.equal(mock.callCount(), 1);
});

test('a run with nothing left to launch leaves nothing', async (t) => {
  assert.deepEqual(await attempted(t, async () => null), { left: [], log: [], pass: { held: false, refused: false } });
});
