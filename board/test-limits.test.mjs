// [Each repo's test time limit adjusts itself](../docs/adr/2026-12-22-0700-each-repos-test-time-limit-adjusts-itself.md)
import { afterEach, beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { answerRun, endRun, grownFiles, lengthWords, limitOf, markPast, pastLimitWaits, pastRunsOf, repoKey, startLimit } from './test-limits.mjs';
import { tempDir } from '../shared/temp-dir.mjs';

let savedHome;
// The clock stands still, so every run ends in the same millisecond, as two can on a fast machine.
beforeEach(() => {
  savedHome = process.env.HOME;
  process.env.HOME = tempDir('test-limits-');
  mock.timers.enable({ apis: ['Date'], now: Date.now() });
});
afterEach(() => {
  mock.timers.reset();
  process.env.HOME = savedHome;
});

const passed = (seconds, more = {}) => endRun({ repo: 'o/r', suite: 'land', seconds, files: {}, passed: true, whole: true, stopped: false, ...more });
const inTurn = async (all) => { for (const seconds of all) await passed(seconds); };
const past = (more = {}) => markPast({ repo: 'o/r', suite: 'land', site: '/sites/a', key: 'w/A1', name: 'A1', minutes: 5, running: ['a.test.mjs'], last: [100, 200], grew: [], tail: '', ...more });
const land = () => limitOf('o/r', 'land');

test('a repo with no runs has 5 minutes for its lands and for its nightly', () => {
  assert.deepEqual([land().minutes, limitOf('o/r', 'nightly').minutes], [5, 5]);
});

test('ten passing runs each under 75% of the limit lower it to the longest of them plus 10%, a whole minute rounded up', async () => {
  await inTurn(Array(9).fill(100));
  assert.equal(land().minutes, 5, 'nine say too little');
  await passed(130);
  assert.equal(land().minutes, 3, '143 seconds rounds up');
  const { changed } = land();
  assert.deepEqual([changed.why, changed.from, changed.seconds], ['lowered', 5, 130]);
  assert.equal(limitOf('o/r', 'nightly').minutes, 5, "the nightly's limit is its own");
  assert.equal(limitOf('o/other', 'land').minutes, 5, "another repo's stays");
});

test('a longest run at exactly 75% of the limit lowers nothing, and one second less does', async () => {
  await inTurn(Array(10).fill(225));
  assert.equal(land().minutes, 5);
  await startLimit('o/r', 'nightly', 20);
  for (let n = 0; n < 10; n++) await passed(899, { suite: 'nightly' });
  assert.equal(limitOf('o/r', 'nightly').minutes, 17, '899 seconds plus 10% is 16.5 minutes');
});

test('one long run among the ten holds the limit until it leaves them', async () => {
  await inTurn([280, ...Array(9).fill(20)]);
  assert.equal(land().minutes, 5);
  await passed(20);
  assert.equal(land().minutes, 1, 'a limit goes no lower than a minute');
});

test('a failing, stopped or small run says nothing about how long the tests take', async () => {
  for (const more of [{ passed: false }, { stopped: true }, { whole: false }]) for (let n = 0; n < 10; n++) await passed(20, more);
  assert.deepEqual([land().minutes, land().runs], [5, []]);
});

test('a run called normal takes the limit to its length plus 25% once it ends, and the next pass keeps it there', async () => {
  await inTurn(Array(9).fill(230));
  const id = await past();
  await answerRun('/sites/a', 'w/A1', 'normal', 'more tests');
  assert.equal(land().minutes, 5, 'it still runs, so its length is unknown');
  await passed(420, { id });
  assert.equal(land().minutes, 9, '525 seconds rounds up');
  assert.deepEqual([land().changed.why, land().changed.from, land().changed.seconds, land().changed.reason], ['raised', 5, 420, 'more tests']);
  await passed(230);
  assert.equal(land().minutes, 9);
  assert.deepEqual(pastRunsOf('/sites/a'), []);
});

test('a run left to go changes no limit, and asks nothing more once it ends', async () => {
  const id = await past();
  await answerRun('/sites/a', 'w/A1', 'leave', 'a busy host');
  await passed(400, { id });
  assert.equal(land().minutes, 5);
  assert.deepEqual(pastRunsOf('/sites/a'), []);
});

test('a run that passed before its answer came still waits for it, and normal then raises the limit at once', async () => {
  const id = await past();
  await passed(310, { id });
  const [wait] = pastLimitWaits('/sites/a', []);
  assert.match(wait.next, /Its tests passed in 5m 10s, past their 5 minute limit/);
  await assert.rejects(answerRun('/sites/a', 'w/A1', 'stop', 'x'), { message: "A1's tests ended already; answer normal or leave" });
  await answerRun('/sites/a', 'w/A1', 'normal', 'just over');
  assert.equal(land().minutes, 7);
  assert.deepEqual(pastLimitWaits('/sites/a', []), []);
});

test('a run called normal after it ended is among the runs once, whether or not it was kept as it ended', async () => {
  for (const { repo, whole } of [{ repo: 'o/whole', whole: true }, { repo: 'o/part', whole: false }]) {
    const id = await past({ repo });
    await passed(310, { repo, id, whole });
    await passed(100, { repo });
    await answerRun('/sites/a', 'w/A1', 'normal', 'just over');
    assert.deepEqual(limitOf(repo, 'land').runs.map((r) => r.seconds).sort(), [100, 310], repo);
  }
});

test('a run that failed or was stopped past its limit waits for no answer', async () => {
  for (const more of [{ passed: false }, { stopped: true }]) {
    const id = await past();
    await passed(400, { id, ...more });
    assert.deepEqual(pastRunsOf('/sites/a'), []);
    await assert.rejects(answerRun('/sites/a', 'w/A1', 'normal', 'x'), { message: 'w/A1 has no tests past their time limit' });
  }
});

test('one limit called normal settles the ended runs it now covers, on every board of the repo', async () => {
  const first = await past(), second = await past({ site: '/sites/b', key: 'w/B1', name: 'B1' });
  await passed(310, { id: first });
  await passed(400, { id: second });
  await answerRun('/sites/b', 'w/B1', 'normal', 'more tests');
  assert.equal(land().minutes, 9, "two boards on one repo share one limit");
  assert.deepEqual(pastRunsOf('/sites/a'), []);
});

test("a run past its limit waits on its own board's orchestrator, naming what runs, the last runs, what grew and each answer", async () => {
  await past({ grew: [{ file: 'a.test.mjs', from: null, to: 61 }, { file: 'b.test.mjs', from: 2, to: 5 }], tail: 'ok 3 - x' });
  assert.deepEqual(pastLimitWaits('/sites/b', []), []);
  const [wait] = pastLimitWaits('/sites/a', [{ key: 'w/A1', ref: '#12', title: 'feat: one', bumpedAt: '' }]);
  assert.deepEqual([wait.key, wait.ref, wait.title, wait.kind, wait.picked], ['w/A1', '#12', 'feat: one', 'tests', null]);
  assert.match(wait.next, /past their 5 minute limit and still running: a\.test\.mjs\. last runs: 1m 40s, 3m 20s\. grew the most: a\.test\.mjs under 1s → 1m 1s, b\.test\.mjs 2s → 5s\. output ends: ok 3 - x\./);
  assert.match(wait.next, /file a task for one you find\. Then answer with test answer w\/A1 <choice> --text "<why, 100 characters or fewer>": normal .* leave .* stop to end it, with --fix "<what the builder should fix>"/);
});

test("the nightly's run waits by its own id, as it has no task", async () => {
  const id = await past({ suite: 'nightly', key: null, name: 'Nightly full suite' });
  const [wait] = pastLimitWaits('/sites/a', []);
  assert.deepEqual([wait.key, wait.title], [id, 'Nightly full suite']);
  assert.match(wait.next, new RegExp(`test answer ${id} <choice>`));
  assert.equal((await answerRun('/sites/a', id, 'leave', 'x')).name, 'Nightly full suite');
  assert.deepEqual(pastLimitWaits('/sites/a', []), [], 'answered, it waits no more');
});

test('a run left to go can still be stopped, and one being stopped takes no other answer', async () => {
  await past();
  await answerRun('/sites/a', 'w/A1', 'leave', 'x');
  await answerRun('/sites/a', 'w/A1', 'stop', 'y');
  await assert.rejects(answerRun('/sites/a', 'w/A1', 'normal', 'z'), { message: "A1's tests are being stopped already" });
});

test('the files that grew are named against the median of the runs that had them, the most first', () => {
  const runs = [{ at: '1', seconds: 1, files: { a: 2, b: 9 } }, { at: '2', seconds: 1, files: { a: 4 } }, { at: '3', seconds: 1, files: { a: 3 } }];
  assert.deepEqual(grownFiles(runs, { a: 10, b: 9.5, c: 30, d: 0.5 }), [{ file: 'c', from: null, to: 30 }, { file: 'a', from: 3, to: 10 }]);
});

test("a board's old minutes start its repo's limit: the larger of two boards', and never over one its runs moved", async () => {
  await startLimit('o/r', 'land', 20);
  await startLimit('o/r', 'land', 15);
  assert.equal(land().minutes, 20);
  await startLimit('o/r', 'land', 30);
  assert.deepEqual([land().minutes, land().changed.why], [30, 'moved']);
  await inTurn(Array(10).fill(100));
  assert.equal(land().minutes, 2);
  await startLimit('o/r', 'land', 60);
  assert.equal(land().minutes, 2);
});

test("a repo's limits are kept by its GitHub name, else its remote, else the folder its boards copy", () => {
  assert.equal(repoKey({ github: 'o/r', remote: 'x', repo: '/r' }), 'o/r');
  assert.equal(repoKey({ github: '', remote: 'git@h:r', repo: '/r' }), 'git@h:r');
  assert.equal(repoKey({ github: '', copy: '/copy', repo: '/worktree' }), '/copy');
  assert.equal(repoKey({ github: '', repo: '/r' }), '/r');
});

test('a length reads in seconds under a minute, else in minutes and seconds', () => {
  assert.deepEqual([45.4, 185, 600].map(lengthWords), ['45s', '3m 5s', '10m 0s']);
});
