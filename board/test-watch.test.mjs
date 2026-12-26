// [Each repo's test time limit adjusts itself](../docs/adr/2026-12-22-0700-each-repos-test-time-limit-adjusts-itself.md)
// A run past its limit, on a clock the test moves: what the orchestrator, the owner or nobody answers, and what becomes
// of the run.
import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { at, board, home, lines, site, write } from './board-fixture.mjs';
import { manualClock } from './manual-clock.mjs';
import { ANSWER_MS, LOOK_MS, stopTests, withinLimit } from './test-watch.mjs';
import { limitOf, pastLimitWaits, pastRunsOf } from './test-limits.mjs';
import { readThreadLog, threadFile } from './cards.mjs';
import { waitsOver } from './landing-line.mjs';
import { passTests } from './test-runs.mjs';

const MINUTE = 60_000;
const SERVER = fileURLToPath(new URL('./server.mjs', import.meta.url));
let savedHome;
beforeEach(() => {
  savedHome = process.env.HOME;
  process.env.HOME = home;
  write(at('kickflip', 'manifest.json'), { sites: Object.fromEntries(['orch', 'audit'].map((route) => [route, { dir: site(route), port: 1, cmd: [process.execPath, SERVER], github: 'o/r' }])) });
});
afterEach(() => { process.env.HOME = savedHome; });

// A run of w/A1's tests on the orch board, once they have started, so its limit is set on the clock. after(ms) moves the clock and waits for the step that falls due; end(answer)
// ends its tests, and stopped says they were stopped. active is when the orchestrator last did anything.
/** @param {{route?: string, key?: string | null, name?: string, suite?: 'land' | 'nightly', active?: () => number | null, files?: Record<string, number>}} [of] */
async function run({ route = 'orch', key = 'w/A1', name = 'A1', suite, active = () => null, files = {} } = {}) {
  const clock = manualClock();
  let end, start, stopped = false;
  const tests = new Promise((resolve) => { end = resolve; });
  const started = new Promise((resolve) => { start = resolve; });
  const began = withinLimit(home, { site: site(route), key, name, suite, clock, lastActive: active }, (watch) => {
    watch.covers(['a.test.mjs'], 1);
    watch.attach({ stop: () => { stopped = true; end({ ok: false, hung: watch.stopped() }); }, output: () => 'one\n\nok 2 - two\n', running: () => ['a.test.mjs'], times: () => files });
    start();
    return tests;
  }, (answer) => answer.ok);
  await started;
  return {
    began, end: (ok = true) => { end({ ok }); return began; },
    after(ms) { const next = clock.timerSet(); clock.advance(ms); return next; },
    advance: clock.advance,
    get stopped() { return stopped; },
  };
}
const thread = (key = 'w/A1') => readThreadLog(threadFile(site('orch'), key));
const hubLines = async () => (await thread()).filter((m) => m.kind === 'hub').map((m) => [m.line, m.text]);
const answer = (...args) => board('--site', 'orch', 'test', 'answer', ...args);
const land = () => limitOf('o/r', 'land').minutes;

test('a run within its limit asks nobody, and its length is kept', async () => {
  const r = await run({ files: { 'a.test.mjs': 61 } });
  r.advance(5 * MINUTE - 1000);
  await r.end();
  assert.deepEqual(pastRunsOf(site('orch')), []);
  assert.deepEqual(limitOf('o/r', 'land').runs.map(({ seconds, files }) => [seconds, files]), [[299, { 'a.test.mjs': 61 }]]);
});

test('past its limit a run goes on, its thread says so and the orchestrator is asked; its end closes the line', async () => {
  const r = await run();
  await r.after(5 * MINUTE);
  assert.equal(r.stopped, false);
  assert.deepEqual(await hubLines(), [['tests-past-limit', 'Tests past their 5 minute limit, still running: orchestrator asked']]);
  const [wait] = pastLimitWaits(site('orch'), []);
  assert.match(wait.next, /still running: a\.test\.mjs\. last runs: none kept yet\. output ends: one \| ok 2 - two\./);
  assert.equal(waitsOver(await thread()).size, 0);
  await r.end(false);
  assert.equal(waitsOver(await thread()).size, 1);
});

test('normal lets the run go on, and its length plus 25% is the limit once it ends', async () => {
  const r = await run();
  await r.after(5 * MINUTE);
  const said = await answer('w/A1', 'normal', '--text', 'more tests');
  assert.equal(said.code, 0, said.err);
  assert.equal(said.out, "A1's tests: normal; its limit follows its length once it ends\n");
  await r.after(60 * MINUTE);
  assert.equal(r.stopped, false);
  await r.end();
  assert.equal(land(), 82, '65 minutes plus 25%');
  assert.deepEqual((await hubLines()).at(-1), ['tests-normal', 'Slow tests are normal, so the limit goes up: more tests']);
});

test('leave lets this run go on past any time, and keeps the limit', async () => {
  const r = await run();
  await r.after(5 * MINUTE);
  await answer('w/A1', 'leave', '--text', 'a busy host');
  await r.after(ANSWER_MS * 3);
  assert.equal(r.stopped, false);
  await r.end();
  assert.equal(land(), 5);
  assert.deepEqual((await hubLines()).at(-1), ['tests-leave', 'Slow tests left to run, limit kept: a busy host']);
});

test('stop ends the run within a look, naming why', async () => {
  const r = await run();
  await r.after(5 * MINUTE);
  await answer('w/A1', 'stop', '--text', 'a.test.mjs waits on a timer');
  r.advance(LOOK_MS);
  assert.deepEqual((await r.began).hung, { after: '5 minutes', why: 'a.test.mjs waits on a timer' });
  assert.equal(land(), 5);
  assert.deepEqual((await hubLines()).map(([line]) => line), ['tests-past-limit', 'tests-stopped']);
  assert.deepEqual(pastRunsOf(site('orch')), []);
});

// [A message between agents shows its summary, and a status line's length is asked for, not enforced](../docs/adr/2026-12-24-1230-a-message-between-agents-shows-its-summary-and-a-lines-length-is-asked-for.md)
test("a stop's fix is in the refusal its builder gets, and not on the thread's line, which says its reason whole", async () => {
  const why = 'a.test.mjs waits on a timer '.repeat(8).trim();
  const clock = manualClock();
  let start;
  const started = new Promise((resolve) => { start = resolve; });
  const runTests = (_, { watch }) => new Promise((resolve) => {
    watch.attach({ stop: () => resolve({ ok: false, hung: { ...watch.stopped(), files: ['a.test.mjs'] }, failedFiles: ['a.test.mjs'] }), output: () => '', running: () => ['a.test.mjs'], times: () => ({}) });
    start();
  });
  const land = passTests(home, { say: () => {}, runTests, outcome: 'nothing landed', whose: { site: site('orch'), key: 'w/A1', name: 'A1', clock, lastActive: () => null } }).catch((e) => e);
  await started;
  const asked = clock.timerSet();
  clock.advance(5 * MINUTE);
  await asked;
  assert.match((await answer('w/A1', 'leave', '--text', 'busy', '--fix', 'x')).err, /--fix goes with stop/);
  const said = await answer('w/A1', 'stop', '--text', why, '--fix', 'Move the clock by hand in a.test.mjs.');
  assert.equal(said.code, 0, said.err);
  clock.advance(LOOK_MS);
  assert.match((await land).message, /\nThe orchestrator says what to fix: Move the clock by hand in a\.test\.mjs\.$/);
  assert.deepEqual((await hubLines()).at(-1), ['tests-stopped', `Stopped its tests past their limit: ${why}`]);
});

test("the owner's Stop ends the run, and says who", async () => {
  const r = await run();
  await r.after(5 * MINUTE);
  await stopTests(site('orch'), 'w/A1');
  r.advance(LOOK_MS);
  assert.equal((await r.began).hung.why, 'the owner tapped Stop');
  assert.deepEqual((await hubLines()).at(-1), ['tests-stopped', 'Stopped its tests past their limit: the owner tapped Stop']);
  await assert.rejects(stopTests(site('orch'), 'w/A1'), { message: 'w/A1 has no tests past their time limit' });
});

test("a signal that aborts while the run's repo is looked up stops it before its tests start", async () => {
  const words = new AbortController();
  let started = false;
  const ran = withinLimit(home, { site: site('orch'), key: 'w/A1', name: 'A1', clock: manualClock(), lastActive: () => null }, async () => { started = true; }, () => true, words.signal);
  words.abort(new Error('new words'));
  await assert.rejects(ran, { message: 'new words' });
  assert.equal(started, false);
});

test('with no answer, and the orchestrator quiet from the start, the run is stopped 15 minutes after it asked', async () => {
  const r = await run();
  await r.after(5 * MINUTE);
  await r.after(ANSWER_MS - LOOK_MS);
  assert.equal(r.stopped, false);
  r.advance(LOOK_MS);
  assert.equal((await r.began).hung.why, 'nobody answered in 15 minutes');
  assert.deepEqual((await hubLines()).at(-1), ['tests-stopped', 'Stopped its tests past their limit: nobody answered in 15 minutes']);
});

test('an orchestrator idle since long before the wait still gets its 15 minutes', async () => {
  const r = await run({ active: () => 1 });
  await r.after(5 * MINUTE);
  await r.after(ANSWER_MS - LOOK_MS);
  assert.equal(r.stopped, false);
  r.advance(LOOK_MS);
  assert.equal((await r.began).ok, false);
});

test('an active orchestrator holds the stop off until it has been quiet 15 minutes', async () => {
  let active = 0;
  const r = await run({ active: () => active });
  await r.after(5 * MINUTE);
  active = 19 * MINUTE;
  await r.after(15 * MINUTE);
  await r.after(13 * MINUTE);
  assert.equal(r.stopped, false, '14 minutes quiet');
  r.advance(MINUTE);
  assert.equal((await r.began).hung.why, 'nobody answered in 15 minutes');
});

test('a run that ends as its answer comes is settled by that answer', async () => {
  const r = await run();
  await r.after(5 * MINUTE);
  await Promise.all([answer('w/A1', 'normal', '--text', 'just over'), r.end()]);
  assert.equal(land(), 7, '300 seconds plus 25%, whichever came first');
  assert.deepEqual(pastRunsOf(site('orch')), []);
});

test('two boards on one repo share its limit, and each run waits on its own board', async () => {
  const one = await run(), two = await run({route: 'audit', key: 'audit/A1' });
  await one.after(5 * MINUTE);
  await two.after(5 * MINUTE);
  assert.deepEqual([pastLimitWaits(site('orch'), []), pastLimitWaits(site('audit'), [])].map((w) => w.map((x) => x.key)), [['w/A1'], ['audit/A1']]);
  await answer('w/A1', 'normal', '--text', 'more tests');
  await one.after(5 * MINUTE);
  await one.end();
  await two.end(false);
  assert.equal(land(), 13);
  const next = await run({ route: 'audit', key: 'audit/A1' });
  next.advance(12 * MINUTE);
  await next.end();
  assert.deepEqual(pastRunsOf(site('audit')), []);
});

test("the nightly has its own limit, and its wait no thread line; its answer goes by the run's id", async () => {
  const r = await run({ key: null, name: 'Nightly full suite', suite: 'nightly' });
  await r.after(5 * MINUTE);
  const [wait] = pastLimitWaits(site('orch'), []);
  await answer(wait.key, 'normal', '--text', 'a full suite');
  await r.after(LOOK_MS);
  await r.after(15 * MINUTE - LOOK_MS);
  await r.end();
  assert.deepEqual([limitOf('o/r', 'nightly').minutes, land()], [25, 5]);
  assert.deepEqual(await hubLines(), []);
});

test('an answer needs one of the three words and why, and a run past its limit', async () => {
  const refused = async (...args) => { const r = await answer(...args); assert.notEqual(r.code, 0); return r.err; };
  assert.match(await refused('w/A1', 'fine', '--text', 'x'), /normal, leave or stop/);
  assert.match(await refused('w/A1', 'normal'), /--text/);
  assert.match(await refused('w/A1', 'normal', '--text', 'x'), /w\/A1 has no tests past their time limit/);
});

// The refusal of a land whose tests nobody answers for. runTests and onBaseRun are passTests' run and base rerun, each
// given untilStopped, a run that only its stop ends.
async function refusedLand({ runTests, onBaseRun }) {
  const clock = manualClock();
  let start;
  const started = new Promise((resolve) => { start = resolve; });
  const untilStopped = (watch, answer) => new Promise((resolve) => {
    watch.attach({ stop: () => resolve(answer()), output: () => '', running: () => ['a.test.mjs'], times: () => ({}) });
    start();
  });
  const land = passTests(home, { say: () => {}, runTests: (_, { watch }) => runTests(watch, untilStopped), outcome: 'nothing landed', onBaseRun: (_, { watch }) => onBaseRun(watch, untilStopped), whose: { site: site('orch'), key: 'w/A1', name: 'A1', clock, lastActive: () => null } }).catch((e) => e);
  await started;
  const asked = clock.timerSet();
  clock.advance(5 * MINUTE);
  await asked;
  clock.advance(ANSWER_MS);
  return (await land).message;
}

test('a stopped run refuses its land naming the limit, the files and why, with no rerun on the base', async () => {
  const runTests = (watch, untilStopped) => untilStopped(watch, () => ({ ok: false, hung: { ...watch.stopped(), files: ['a.test.mjs'] }, failedFiles: ['a.test.mjs'], log: '/logs/x.tap' }));
  assert.equal(await refusedLand({ runTests, onBaseRun: () => assert.fail('rerun') }),
    'tests stopped past their time limit of 5 minutes in a.test.mjs (nobody answered in 15 minutes); nothing landed\nFull test output: /logs/x.tap');
  assert.equal(lines(path.join(site('orch'), 'data', 'threads', 'w__A1.jsonl')).at(-1).kind, 'wait-over');
});

test("a run stopped while its failing files rerun on the base refuses as stopped, not as the change's own failure", async () => {
  const runTests = async () => ({ ok: false, fail: 1, failedFiles: ['x.test.mjs'], signatures: { 'x.test.mjs': ['a'] }, touched: [], failures: ['x'] });
  const onBaseRun = (watch, untilStopped) => untilStopped(watch, () => ({ failedFiles: [], signatures: {} }));
  assert.equal(await refusedLand({ runTests, onBaseRun }),
    'tests stopped past their time limit of 5 minutes in x.test.mjs (nobody answered in 15 minutes); nothing landed');
});
