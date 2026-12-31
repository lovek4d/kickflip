// [The orchestrator looks at each long run every 30 minutes](../docs/adr/2026-12-24-1440-the-orchestrator-looks-at-each-long-run-every-30-minutes.md)
import { home } from '../shared/scratch-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { startBoard } from '../shared/start-board.mjs';
import { eventLog, listBoard } from '../shared/test-helpers.mjs';
import { waitsOf } from '../bin/event-lines.mjs';
import { lookWaits, saveLooks } from './run-looks.mjs';
import { testReport } from './store.mjs';

const base = Date.parse('2026-12-24T10:00:00.000Z');
const ms = (min) => base + min * 60000;
const iso = (min) => new Date(ms(min)).toISOString();

const write = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value)); };
const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

// A board whose tasks A1 and A2 are In Progress, each run's record in agents by its file's name.
function site(t, agents, threads = {}) {
  const dir = fs.mkdtempSync(path.join(home, 'looks-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  write(path.join(dir, 'board.json'), { items: 'data/items.json', slug: 'w' });
  listBoard(dir);
  write(path.join(dir, 'data', 'items.json'), { items: ['A1', 'A2'].map((id) => ({ id, title: `feat: ${id}`, lane: 'progress', phase: 'building' })) });
  write(path.join(dir, 'data', 'owner.json'), { items: [] });
  for (const [name, record] of Object.entries(agents)) write(path.join(dir, 'data', 'agents', `${name}.json`), record);
  for (const [key, lines] of Object.entries(threads)) write(path.join(dir, 'data', 'threads', `${key.replace('/', '__')}.jsonl`), lines.map((l) => `${JSON.stringify(l)}\n`).join(''));
  return dir;
}
const recordOf = (dir, name) => read(path.join(dir, 'data', 'agents', `${name}.json`));
const woke = (dir, min) => write(path.join(dir, 'data', 'watcher.json'), { pid: 1, since: iso(min), last_wake: iso(min) });

const run = (more = {}) => ({ label: 'Builder', kind: 'claude', started: iso(0), session: { id: 's', pid: 7, log: 'b.log', at: iso(0) }, ...more });
const agent = (name = 'main', more = {}) => ({ name, kind: 'claude', started: iso(0), done: null, log: 'b.log', pid: 7, ...more });
const card = (id = 'A1', more = {}) => ({ key: `w/${id}`, ref: id, title: `feat: ${id}`, kind: 'work', lane: 'progress', agents: [agent()], builder: { held: false }, waits: [], stale: false, ...more });
const looksAt = (dir, min, items = [card()], previous = [], reads = {}) => lookWaits(dir, { items }, previous, { now: () => new Date(ms(min)), inLine: {}, paused: false, ...reads });
// The looks at minute min, stored and their runs marked, as the board's check does.
const lookAt = async (dir, ...of) => {
  const looks = await looksAt(dir, ...of);
  await saveLooks(dir, looks);
  return looks;
};
const status = (min, text, more = {}) => ({ ts: iso(min), who: 'claude', kind: 'status', run: iso(0), phase: 'building', text, ...more });

test('a run is looked at once it has gone 30 minutes, and again 30 minutes after that look', async (t) => {
  const dir = site(t, { A1: run() });
  assert.deepEqual(await lookAt(dir, 29), []);
  const [look, ...rest] = await lookAt(dir, 30);
  assert.deepEqual([rest, look.key, look.ref, look.kind, look.since, look.hidden], [[], 'w/A1', 'A1', 'look', iso(30), true]);
  assert.equal(recordOf(dir, 'A1').looked_at, iso(30));
  assert.deepEqual(await lookAt(dir, 59), []);
  assert.match((await lookAt(dir, 60))[0].next, /^Its builder, 1h in/);
});

test('a look stands as it is until the session has woken since, and none is added to it meanwhile', async (t) => {
  const dir = site(t, { A1: run() });
  const looks = await lookAt(dir, 30);
  assert.deepEqual(await lookAt(dir, 90, [card()], looks), looks, 'nobody was awake');
  woke(dir, 29);
  assert.deepEqual(await lookAt(dir, 90, [card()], looks), looks, 'its last wake was before the look');
  write(path.join(dir, 'data', 'watcher.json'), { pid: 1, since: iso(20), last_wake: iso(20), woke_at: iso(31) });
  assert.deepEqual(await lookAt(dir, 31, [card()], looks), looks, 'the wake still prints');
  write(path.join(dir, 'data', 'watcher.json'), { pid: 1, since: iso(20), last_wake: iso(20), woke_at: iso(31), exited_at: iso(31) });
  assert.deepEqual(await lookAt(dir, 32, [card()], looks), [], 'the wake has printed it');
  woke(dir, 31);
  assert.deepEqual(await lookAt(dir, 32, [card()], looks), [], 'and the next watcher runs');
});

test('a look goes with the run it was for, whatever else then runs on the task', async (t) => {
  const beside = { kind: 'grill', label: 'Grill', session: { id: 'g', pid: 9, log: 'g.log', at: iso(0) } };
  const dir = site(t, { A1: run(), 'A1@grill': run(beside), 'A1@lander': run({ started: iso(31), session: { id: 'l', pid: 8, log: 'l.log', at: iso(31) } }) });
  const ended = agent('main', { done: iso(31) });
  const lander = agent('lander', { started: iso(31) });
  const grill = agent('grill', { kind: 'grill', beside: true, pid: 9 });
  const looks = await lookAt(dir, 30);
  assert.deepEqual(await lookAt(dir, 32, [card('A1', { agents: [ended] })], looks), []);
  assert.deepEqual(await lookAt(dir, 32, [card('A1', { agents: [ended, lander] })], looks), []);
  assert.deepEqual(await lookAt(dir, 32, [card('A1', { agents: [agent('main', { started: iso(31) })] })], looks), [], 'a new build is another run');
  assert.deepEqual(await lookAt(dir, 32, [card('A1', { agents: [agent('main', { waits: 'tests' })] })], looks), looks, 'one waiting on its helper still runs');

  const both = await lookAt(dir, 60, [card('A1', { agents: [agent(), grill] })]);
  assert.match(both[0].next, /Its builder.*Its grill agent/);
  const [left] = await lookAt(dir, 62, [card('A1', { agents: [ended, lander, grill] })], both);
  assert.deepEqual([left.since, left.runs.map((r) => r.name)], [both[0].since, ['grill']]);
  assert.match(left.next, /^Its grill agent, 1h in/);
  assert.doesNotMatch(left.next, /Its builder/);
});

test('a check that fails before its looks are stored leaves each run due', async (t) => {
  const dir = site(t, { A1: run() });
  // No record can be read under such a name.
  await assert.rejects(looksAt(dir, 30, [card(), card('A2', { agents: [agent('not a name')] })]));
  assert.equal(recordOf(dir, 'A1').looked_at, undefined);
  const looks = await looksAt(dir, 31);
  assert.equal(looks.length, 1);
  assert.equal(recordOf(dir, 'A1').looked_at, undefined, 'nor does the look itself mark it');
  await saveLooks(dir, looks);
  assert.equal(recordOf(dir, 'A1').looked_at, iso(31));
});

test("test runs are told as the task's, since a helper beside the builder takes their lines", async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: ms(20) });
  const dir = site(t, { A1: run(), 'A1@tests': run({ kind: 'helper', label: 'tests', started: iso(1) }), 'A1@grill': run({ kind: 'grill' }) },
    { 'w/A1': [status(5, 'Tests building: the fixtures', { run: iso(1) })] });
  // The builder's own test run, as board.mjs test reports it.
  await (await testReport(dir, 'w/A1', { phase: 'building' })).end('1 passed, 3 failed', { failed: 3 });
  const [{ runs }] = await lookAt(dir, 40, [card('A1', { agents: [agent(), agent('tests', { kind: 'helper', started: iso(1) }), agent('grill', { kind: 'grill', beside: true })] })]);
  const [builder, helper, grill] = runs.map((r) => r.words);
  assert.match(builder, /^Its builder, 40m in\. Since it started: 1 test run on its task \(3 failed\)/);
  assert.match(helper, /^Its helper tests, 39m in: "Tests building: the fixtures"\. Since it started: 1 test run on its task \(3 failed\)/);
  assert.match(grill, /^Its grill agent, 40m in\. If it goes in circles/, 'a planner runs no tests');
});

test('every run due is in one look, the runs of one task in one line', async (t) => {
  const beside = { kind: 'reader', beside: true, session: { id: 'k', pid: 9, log: 'k.log', at: iso(0) }, brief: { skill: 'audit' } };
  const dir = site(t, { A1: run(), 'A1@reader-1': run(beside), 'A1@tests': run({ kind: 'helper', label: 'tests' }), A2: run() });
  const items = [card('A1', { agents: [agent(), agent('reader-1', { kind: 'reader', skill: 'audit', beside: true, pid: 9, log: 'k.log' }), agent('tests', { kind: 'helper' })] }), card('A2')];
  const looks = await lookAt(dir, 30, items);
  assert.deepEqual(looks.map((w) => w.key), ['w/A1', 'w/A2']);
  assert.match(looks[0].next, /Its builder, 30m in/);
  assert.match(looks[0].next, /Its \/audit skill, 30m in/);
  assert.match(looks[0].next, /Its helper tests, 30m in/);
  assert.match(looks[0].next, /builder resume w\/A1 --text ".*agent stop w\/A1 --agent main/);
  assert.match(looks[0].next, /agent stop w\/A1 --agent reader-1/);
  assert.match(looks[0].next, /agent stop w\/A1 --agent tests/);
});

test('a resumed build counts from its resume, not from its first start', async (t) => {
  const dir = site(t, { A1: run({ session: { id: 's', pid: 7, log: 'b.log', at: iso(300) } }) });
  assert.deepEqual(await lookAt(dir, 329), []);
  assert.match((await lookAt(dir, 330))[0].next, /^Its builder, 30m in/);
});

test('nothing is looked at while the board knows what it waits on, or it is stale already', async (t) => {
  const dir = site(t, { A1: run() });
  const none = async (it, reads) => assert.deepEqual(await lookAt(dir, 40, [card('A1', it)], [], reads), [], JSON.stringify([it, reads]));
  await none({}, { inLine: { 'w/A1': true } });
  await none({}, { paused: true });
  await none({ builder: { held: true } });
  await none({ builder: { held: false, pause: { paused: true } } });
  await none({ waits: [{ kind: 'ask' }] });
  await none({ stale: true });
  await none({ stalled: { reason: 'x' } });
  for (const more of [{ done: iso(5) }, { started: null }, { unlaunched: true }, { rerun: { at: iso(5) } }, { waits: 'tests' }]) await none({ agents: [agent('main', more)] });
  assert.equal(recordOf(dir, 'A1').looked_at, undefined);
  assert.equal((await lookAt(dir, 41)).length, 1, 'it is due as soon as that ends');
});

test('a look passes by a run quiet for 10 minutes, which is left to be called quiet at 30, and takes it once it moves', async (t) => {
  const dir = site(t, { A1: run(), 'A1@grill': run({ kind: 'grill', label: 'Grill', session: { id: 'g', pid: 9, log: 'g.log', at: iso(0) } }) });
  const built = (min) => card('A1', { builder: { held: false, silentSince: iso(min) } });
  assert.deepEqual(await lookAt(dir, 30, [built(20)]), []);
  assert.equal((await lookAt(dir, 30, [built(21)])).length, 1);
  const beside = (min) => card('A1', { agents: [agent('grill', { kind: 'grill', beside: true, pid: 9 })], builder: null, besideRuns: [{ name: 'grill', silentSince: iso(min) }] });
  assert.deepEqual(await lookAt(dir, 30, [beside(20)]), []);
  assert.equal((await lookAt(dir, 30, [beside(21)])).length, 1);
});

test('a look tells the step, the test runs, the commits and the files since the last one', async (t) => {
  const tree = fs.mkdtempSync(path.join(home, 'tree-'));
  t.after(() => fs.rmSync(tree, { recursive: true, force: true }));
  const git = (min, ...args) => execFileSync('git', ['-C', tree, '-c', 'user.name=T', '-c', 'user.email=t@example.com', ...args], { env: { ...process.env, GIT_COMMITTER_DATE: iso(min), GIT_AUTHOR_DATE: iso(min) } });
  const file = (name, min) => { fs.writeFileSync(path.join(tree, name), `${name} ${min}`); fs.utimesSync(path.join(tree, name), new Date(ms(min)), new Date(ms(min))); };
  const commit = (min, ...names) => { for (const name of names) file(name, min); git(min, 'add', '.'); git(min, 'commit', '--quiet', '-m', 'x'); };
  git(-60, 'init', '--quiet', '-b', 'main');
  commit(-60, 'old');
  git(-60, 'checkout', '--quiet', '-b', 'card');
  commit(10, 'early');

  const dir = site(t, { A1: run({ worktree: { path: tree, branch: 'card', repo: tree } }) }, { 'w/A1': [
    status(5, 'Building: 3 passed, 9 failed in 0m 1s', { test: 'end', failed: 9 }),
  ] });
  const [first] = await lookAt(dir, 30);
  assert.match(first.next, /Since it started: 1 commit, 1 file changed, 1 test run on its task \(9 failed\)/);

  fs.appendFileSync(path.join(dir, 'data', 'threads', 'w__A1.jsonl'), [
    status(31, 'Building: 3 passed, 3 failed in 0m 1s', { test: 'end', failed: 3 }),
    status(40, 'Building: 3 passed, 3 failed in 0m 2s', { test: 'end', failed: 3 }),
    status(45, 'Building: stopped', { test: 'end' }),
    status(50, 'Building: 6 passed, 0 failed in 0m 2s', { test: 'end', failed: 0 }),
    status(55, 'Building: the last {ref1}', { refs: [{ type: 'pr', project: 'o/r', id: 9 }] }),
  ].map((l) => `${JSON.stringify(l)}\n`).join(''));

  // The base's own new commit, taken in by a rebase, is none of the run's.
  git(35, 'checkout', '--quiet', 'main');
  commit(35, 'base');
  git(36, 'checkout', '--quiet', 'card');
  git(36, 'rebase', '--quiet', 'main');
  commit(45, 'a', 'b');
  commit(46, 'b');
  file('b', 50);
  file('c', 52);
  const [second] = await lookAt(dir, 60);
  assert.match(second.next, /4 test runs on its task \(3 failed, 3 failed, stopped, passed\)/);
  assert.match(second.next, /, 1h in: "Building: the last .*#9.*"\. Since the last look: 3 commits, 4 files changed/, 'the replayed commit counts, the base\'s does not');
});

test('the board wakes the session once with a look, never reminds of it, and the page never lists it', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: ms(29) });
  const dir = site(t, { A1: { label: 'Builder', kind: 'codex', started: iso(0) } });
  // Its newest line keeps it from reading stale.
  const thread = path.join(dir, 'data', 'threads', 'w__A1.jsonl');
  const says = (min) => { fs.mkdirSync(path.dirname(thread), { recursive: true }); fs.appendFileSync(thread, `${JSON.stringify(status(min, `Building: step ${min}`))}\n`); };
  const { base: url, minute, settled } = await startBoard(t, { site: dir });
  const at = async (min) => { t.mock.timers.setTime(ms(min)); says(min); minute(); await settled(); };
  const looks = () => waitsOf(dir).filter((w) => w.kind === 'look');
  const wakes = () => eventLog(dir, 'waits-history.jsonl').filter((e) => e.kind === 'orchestrator-waits' && [...e.data.opened, ...e.data.again].some((w) => w.kind === 'look')).length;

  await at(29);
  assert.deepEqual([looks(), wakes()], [[], 0]);
  await at(30);
  assert.deepEqual([looks().map((w) => w.key), wakes()], [['w/A1'], 1]);
  assert.match(looks()[0].next, /step 30/);
  assert.equal(recordOf(dir, 'A1').looked_at, looks()[0].since);
  const board = await (await fetch(`${url}/api/board`)).json();
  assert.deepEqual(board.orchestratorWaits, []);
  await at(41);
  assert.equal(wakes(), 1);
  woke(dir, 42);
  await at(43);
  assert.deepEqual([looks(), wakes()], [[], 1]);
});
