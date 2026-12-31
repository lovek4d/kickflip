// [One test gate decides whether a build may move on](../docs/adr/2026-12-23-0152-one-test-gate-decides-whether-a-build-may-move-on.md)
// What the tests before a PR's push, or a plain remote's, do to the build and its task (finish.mjs sendForReview).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { calls, fakeGh } from '../shared/fake-gh.mjs';
import { dropLand } from './land-state.mjs';
import { endLand, landTo } from './land-moves.mjs';
import { editItem } from './edit-item.mjs';
import { placeIn } from './cards.mjs';
import { boardWith, boardWorktree, commit, failing, failingOnMain, finishWith, git, home, itemOf, launched, onHome, passing, record, remoteBoard, site, threadOf } from './board-fixture.mjs';

const BROKEN = "import test from 'node:test';\ntest('old', () => { throw new Error('boom'); });\n";
const ghDir = () => path.join(home, 'gh');
const env = () => ({ PATH: `${fakeGh(ghDir())}:${process.env.PATH}` });
const b = (...args) => boardWith(['--site', 'orch', ...args], env());
const opened = () => calls(ghDir()).filter((a) => a[0] === 'pr' && a[1] === 'create').length;

// The card's build on a board that opens PRs, one commit on its branch. files are on main first. → origin
/** @param {any} t @param {{files?: Record<string, string>, nodeTests?: boolean}} [of] */
async function built(t, { files = {}, ...opts } = {}) {
  onHome(t);
  const origin = remoteBoard(() => ({ github: 'owner/project' }), opts);
  for (const [file, text] of Object.entries(files)) commit(origin, file, text);
  git(path.join(home, 'clone'), 'pull', '--quiet');
  launched('orch', 'w/A1');
  assert.equal((await b('builder', 'start', 'w/A1', '--kind', 'build')).code, 0);
  commit(boardWorktree(), 'work.txt', 'built\n', 'feat: work\n\nRefs: A1');
  return origin;
}
const pushedTo = (origin) => git(origin, 'branch', '--list', 'me/orch/a1') !== '';

test("a check of the repo's already failing on main refuses neither the hand-back nor the push after it, and the draft PR opens", async (t) => {
  const origin = await built(t, { nodeTests: true, files: { 'old.test.mjs': BROKEN, 'board/test-map.json': JSON.stringify({ checks: ['old.test.mjs'] }) } });
  assert.equal((await b('builder', 'call', 'w/A1', 'Kept the name')).code, 0);
  const handed = await b('builder', 'done', 'w/A1', '--summary', 'Built it.', '--text', 'Checked it.');
  assert.equal(handed.code, 0, handed.err);
  const verified = await b('builder', 'verified', 'w/A1', '--title', 'feat(board): the work');
  assert.equal(verified.code, 0, verified.err);
  assert.match(verified.out, /old\.test\.mjs fail on the base too, so the change didn't break them/);
  assert.match(verified.out, /^A1: draft PR #100 opened$/m);
  assert.equal(pushedTo(origin), true);
});

test('a push whose test fails on main another way, or on its own account, is refused and resumes its builder', async (t) => {
  const origin = await built(t);
  for (const tests of [failingOnMain(['old.test.mjs'], { same: false }), failing()]) {
    const r = await finishWith(tests, { env: env() });
    assert.equal(r.code, 1, r.out);
    assert.match(r.err, /^tests failed in .*; nothing was pushed/);
    assert.deepEqual([pushedTo(origin), opened()], [false, 0]);
  }
});

// Each way the tests end, and how the task stops wanting its push meanwhile.
const ENDS = { pass: passing, fail: (during) => ({ runTests: async () => { await during(); return failing().runTests(); } }) };
const orch = () => site('orch');
const CANCELS = {
  closed: { cancel: () => editItem(orch(), 'w/A1', (item) => { placeIn(item, 'done', undefined, undefined, 'tap'); dropLand(item); }), why: 'closed' },
  'sent back': { cancel: () => endLand(orch(), 'w/A1'), why: 'sent back' },
  'taken back by its builder': { cancel: () => landTo(orch(), 'w/A1', 'fixing', { from: 'orchestrator', reason: 'Rename it' }), why: 'stopped' },
};
for (const [end, tests] of Object.entries(ENDS)) {
  for (const [how, { cancel, why }] of Object.entries(CANCELS)) {
    test(`a build ${how} while its push is tested pushes nothing and opens no PR when the tests ${end}, and its thread says so`, async (t) => {
      const origin = await built(t);
      let left;
      const r = await finishWith(tests(async () => { await cancel(); left = itemOf(); }), { env: env() });
      assert.equal(r.code, 0, r.err);
      assert.match(r.out, /not pushed: .* was closed, sent back or stopped while its build was tested/);
      assert.deepEqual([pushedTo(origin), opened()], [false, 0]);
      assert.deepEqual([itemOf(), record().rerun], [left, undefined]);
      assert.deepEqual(threadOf().filter((m) => m.line === 'land-cancelled').map((m) => m.text), [`Not pushed: the task was ${why} while its build was tested`]);
    });
  }
}
