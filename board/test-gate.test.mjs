// [One test gate decides whether a build may move on](../docs/adr/2026-12-23-0152-one-test-gate-decides-whether-a-build-may-move-on.md)
// The gate's rules, purpose by purpose, with real git and a scripted test run. What each caller does with its answer is
// tested at the caller (land-queue.test.mjs, hand-back-tests.test.mjs, push-tests.test.mjs).
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { throughTestGate } from './test-gate.mjs';
import { testTurn } from './test-runs.mjs';
import { testedRef } from './worktree.mjs';
import { failing, failingOnMain, git, onHome, passing, scratchRepo } from './board-fixture.mjs';

// What each purpose does: turn, whether it takes the host's test turn; marks, whether a clean pass and an excused one mark
// the commit tested; toLand, whether a failure main shares in another way passes; undone and lost, its refusals' words.
/** @type {Record<string, {turn: boolean, marks: [boolean, boolean], toLand: boolean, undone: RegExp, lost: RegExp}>} */
const RULES = {
  land: { turn: true, marks: [true, true], toLand: false, undone: /; nothing landed/, lost: /^not landed: #1 was closed, sent back or stopped while its land ran$/ },
  push: { turn: true, marks: [true, true], toLand: false, undone: /; nothing was pushed/, lost: /^not pushed: #1 was closed, sent back or stopped while its build was tested$/ },
  check: { turn: false, marks: [false, false], toLand: true, undone: /; fix them, commit and run builder done again/, lost: /^the build changed since its hand-off$/ },
  'whole check': { turn: true, marks: [true, false], toLand: true, undone: /; fix them, commit and run builder done again/, lost: /^the build changed since its hand-off$/ },
  'rebase check': { turn: true, marks: [true, false], toLand: true, undone: /; nothing was pushed/, lost: /^the build changed since its hand-off$/ },
};

let repo, head;
beforeEach((t) => {
  onHome(t);
  repo = scratchRepo();
  head = git(repo, 'rev-parse', 'HEAD');
});
// The gate run for purpose on the scratch repo's own checkout. → its answer
const gate = (purpose, steps, task = {}) => throughTestGate(purpose, { dir: repo, repo, branch: 'main', base: 'main', name: '#1' }, task, { say: () => {}, prepare: () => ({ head, testedOn: head }), next: () => 'moved on', ...steps });
const marked = () => git(repo, 'for-each-ref', '--format=%(objectname)', testedRef('main')) === head;

for (const [purpose, rules] of Object.entries(RULES)) {
  test(`${purpose}: a clean pass and one main's own failure excuses move on, and mark the commit tested as the purpose says`, async () => {
    const found = [];
    assert.equal(await gate(purpose, passing()), 'moved on');
    assert.equal(marked(), rules.marks[0]);
    git(repo, 'update-ref', '-d', testedRef('main'));
    assert.equal(await gate(purpose, { ...failingOnMain(['old.test.mjs']), found: (files) => found.push(...files) }), 'moved on');
    assert.deepEqual([marked(), found], [rules.marks[1], ['old.test.mjs']]);
  });

  test(`${purpose}: a failure of the build's own refuses it in the purpose's words, and one main shares another way ${rules.toLand ? 'is left to the land' : 'refuses it too'}`, async () => {
    const next = () => assert.fail('it moved on');
    await assert.rejects(gate(purpose, { ...failing(), next }), rules.undone);
    const shared = failingOnMain(['old.test.mjs'], { same: false });
    if (rules.toLand) assert.equal(await gate(purpose, shared), 'moved on');
    else await assert.rejects(gate(purpose, { ...shared, next }), (e) => { assert.deepEqual(/** @type {any} */ (e).failsOnBase, ['old.test.mjs']); return true; });
    assert.equal(marked(), false);
  });

  test(`${purpose}: a task that stops wanting it during the tests is refused, whether they pass or fail`, async () => {
    for (const { runTests } of [passing(), failing()]) {
      let why = null;
      const steps = { runTests: async () => { why = 'closed'; return runTests(); }, next: () => assert.fail('it moved on') };
      await assert.rejects(gate(purpose, steps, { lost: () => why }), (e) => {
        const { message, cancelled } = /** @type {any} */ (e);
        assert.match(message, rules.lost);
        assert.equal(cancelled, 'closed');
        return true;
      });
    }
  });

  test(`${purpose}: it ${rules.turn ? "holds the host's test turn until its next step ends" : 'takes no test turn'}`, async () => {
    const waited = [];
    let other;
    await gate(purpose, {
      ...passing(),
      next: async () => {
        // Asked for during the next step: it waits only if the turn is still held.
        await new Promise((settled) => { other = testTurn('#2', () => settled(null), { say: () => {}, onWait: (card) => { waited.push(card); settled(null); } }); });
        return true;
      },
    });
    await other;
    assert.deepEqual(waited, rules.turn ? ['#1'] : []);
  });
}

test('a next step that finds the base moved has the branch prepared and tested again, each wait and run told to the times', async () => {
  const told = [];
  const times = { waits: () => told.push('waits'), ready: () => told.push('ready'), start: () => told.push('start'), end: (result) => told.push(result) };
  let moves = 0;
  assert.equal(await gate('land', { ...passing(), next: () => ++moves === 2 && 'landed' }, { times }), 'landed');
  assert.deepEqual(told, ['waits', 'ready', 'start', 'passed', 'waits', 'ready', 'start', 'passed']);
});

test('a build with nothing to test takes no turn and runs no test, but its task is still asked', async () => {
  const steps = { nothingToTest: () => true, prepare: () => ({ head, testedOn: head, tested: true }), runTests: () => assert.fail('it was tested') };
  const task = { testWait: { onWait: () => assert.fail('it waits for no turn'), onTurn: () => {} } };
  await testTurn('#9', async () => {
    assert.equal(await gate('push', steps, task), 'moved on');
    await assert.rejects(gate('push', steps, { ...task, lost: () => 'closed' }), /not pushed: #1 was closed/);
  }, { say: () => {} });
});

test("a push that failed keeps its own error on a task closed meanwhile: its land is on the base already", async () => {
  const pushFailed = Object.assign(new Error("main didn't reach origin"), { pushFailed: 'refused' });
  let why = null;
  await assert.rejects(gate('land', { ...passing(), next: () => { why = 'closed'; throw pushFailed; } }, { lost: () => why }), pushFailed);
});
