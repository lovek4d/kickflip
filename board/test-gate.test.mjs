// [One test gate decides whether a build may move on](../docs/adr/2026-12-23-0152-one-test-gate-decides-whether-a-build-may-move-on.md)
// The gate's rules, purpose by purpose, with real git and a scripted test run. What each caller does with its answer is
// tested at the caller (land-queue.test.mjs, hand-back-tests.test.mjs, push-tests.test.mjs).
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { AsyncLocalStorage } from 'node:async_hooks';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { machineFile } from '../shared/machine-gate.mjs';
import { logsDir } from '../shared/run-log.mjs';
import { queuedAsks } from './land-queue.mjs';
import { throughTestGate } from './test-gate.mjs';
import { limitOf, repoOf } from './test-limits.mjs';
import { nodeTests, testTurn } from './test-runs.mjs';
import { testedRef } from './worktree.mjs';
import { failing, failingOnMain, git, home, onHome, passing, scratchRepo, write } from './board-fixture.mjs';

// What each purpose does: turn, whether it takes the host's test turn; marks, whether a clean pass and an excused one mark
// the commit tested; toLand, whether a failure main shares in another way passes; undone and lost, its refusals' words.
const NOT_PUSHED = /^not pushed: #1 was closed, sent back or stopped while its build was tested$/;
/** @type {Record<string, {turn: boolean, marks: [boolean, boolean], toLand: boolean, undone: RegExp, lost: RegExp}>} */
const RULES = {
  land: { turn: true, marks: [true, true], toLand: false, undone: /; nothing landed/, lost: /^not landed: #1 was closed, sent back or stopped while its land ran$/ },
  push: { turn: true, marks: [true, true], toLand: false, undone: /; nothing was pushed/, lost: NOT_PUSHED },
  check: { turn: false, marks: [false, false], toLand: true, undone: /; fix them, commit and run builder done again/, lost: NOT_PUSHED },
  'whole check': { turn: true, marks: [true, false], toLand: true, undone: /; fix them, commit and run builder done again/, lost: NOT_PUSHED },
  'rebase check': { turn: true, marks: [true, false], toLand: true, undone: /; nothing was pushed/, lost: NOT_PUSHED },
};

let repo, head;
beforeEach((t) => {
  onHome(t);
  repo = scratchRepo();
  head = git(repo, 'rev-parse', 'HEAD');
});
// The gate run for purpose on the scratch repo's own checkout. → its answer
const gate = (purpose, steps, task = {}) => throughTestGate(purpose, { dir: repo, repo, branch: 'main', base: 'main', name: '#1', whose: { site: home, name: '#1' } }, task, { say: () => {}, prepare: () => ({ head, testedOn: head }), next: () => 'moved on', ...steps });
// apart(fn): fn run as no part of the turn it is called in, whose own commands wait for none.
const apart = AsyncLocalStorage.snapshot();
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
        await new Promise((settled) => { other = apart(() => testTurn('#2', () => settled(null), { say: () => {}, onWait: (card) => { waited.push(card); settled(null); } })); });
        return true;
      },
    });
    await other;
    assert.deepEqual(waited, rules.turn ? ['#1'] : []);
  });
}

// [A build nobody wants any more leaves the test gate at once](../docs/adr/2026-12-23-1830-a-build-nobody-wants-any-more-leaves-the-test-gate-at-once.md)
// A task whose file the gate watches: end(why) has it stop wanting its build, as a write of its item file does.
function watchedTask(more = {}) {
  const file = path.join(home, 'item.json');
  let why = null;
  write(file, {});
  const end = (reason) => {
    why = reason;
    write(`${file}.tmp`, { why });
    fs.renameSync(`${file}.tmp`, file);
  };
  return { end, task: { file, lost: () => why, ...more } };
}
const refused = (rules) => (/** @type {any} */ e) => {
  assert.match(e.message, rules.lost);
  assert.equal(e.cancelled, 'closed');
  return true;
};
// A refusal of purpose's gate run with steps and task, once the task stops wanting the build before its branch is readied.
async function refusedUntouched(purpose, steps, task) {
  const did = [];
  const prepare = () => { did.push('readied'); return { head, testedOn: head }; };
  const runTests = async () => { did.push('tested'); return { ok: true, pass: 1 }; };
  await assert.rejects(gate(purpose, { ...steps, prepare, runTests }, task), refused(RULES[purpose]));
  assert.deepEqual(did, []);
}
// A test file of the scratch repo that never ends: up resolves once it runs, and gone once its process has ended.
function hangingTest() {
  const fifo = path.join(home, 'hang.fifo');
  execFileSync('mkfifo', [fifo]);
  write(path.join(repo, 'hang.test.mjs'), `import fs from 'node:fs';\nimport test from 'node:test';\nfs.writeSync(fs.openSync(${JSON.stringify(fifo)}, 'w'), 'up');\ntest('hangs', () => new Promise(() => { setInterval(() => {}, 1000); }));\n`);
  const held = fs.createReadStream(fifo);
  return { up: once(held, 'data'), gone: once(held, 'end') };
}
const runHanging = (dir, of) => nodeTests(dir, { ...of, files: ['hang.test.mjs'] });
const logs = () => (fs.existsSync(logsDir()) ? fs.readdirSync(logsDir()) : []);

for (const [purpose, rules] of Object.entries(RULES)) {
  if (rules.turn) {
    test(`${purpose}: a task that stops wanting it while it waits for a turn leaves the line at once, with no test run and its branch as it was`, async () => {
      const { end, task } = watchedTask();
      await testTurn('#9', async () => {
        await apart(() => refusedUntouched(purpose, {}, { ...task, testWait: { onWait: () => end('closed'), onTurn: () => {} } }));
        assert.deepEqual(queuedAsks('landtest'), []);
      }, { say: () => {} });
    });
  }

  test(`${purpose}: a task that stops wanting it while the host is busy ends its wait at once, with no test run and its branch as it was`, async () => {
    const { end, task } = watchedTask();
    write(machineFile(home), { state: 'busy' });
    const wait = (_, __, { signal }) => { end('closed'); return once(signal, 'abort'); };
    await refusedUntouched(purpose, { wait }, task);
    await testTurn('#2', () => {}, { onWait: () => assert.fail('the turn is free') });
  });

  test(`${purpose}: a task that stops wanting it before its branch is readied is asked there, whether or not the change was heard`, async () => {
    await refusedUntouched(purpose, {}, { lost: () => 'closed' });
  });

  test(`${purpose}: a task that stops wanting it while its tests run ends the run, keeps nothing of it, and gives the turn to the next build`, async () => {
    const told = [];
    const tell = (what) => () => { told.push(what); };
    const { end, task } = watchedTask({ times: { start: tell('start'), end: tell('end') }, report: { start: tell('began'), update: () => {}, end: tell('ended') } });
    const { up, gone } = hangingTest();
    const running = gate(purpose, { runTests: runHanging, next: () => assert.fail('it moved on') }, task);
    const ended = assert.rejects(running, refused(rules));
    await up;
    const next = testTurn('#2', () => 'its turn', { say: () => {} });
    end('closed');
    await Promise.all([ended, gone]);
    assert.equal(await next, 'its turn');
    assert.deepEqual([told, logs(), limitOf(repoOf(home, repo), 'land').runs, marked()], [['start', 'began'], [], [], false]);
  });
}

test('a hand-back whose build changed since its hand-off is refused as that', async () => {
  for (const purpose of ['check', 'whole check', 'rebase check']) {
    await assert.rejects(gate(purpose, passing(), { lost: () => 'changed' }), { message: 'the build changed since its hand-off', cancelled: 'changed' });
  }
});

test('the rerun of the failing files on the base is ended the same way', async () => {
  const { end, task } = watchedTask();
  const { up, gone } = hangingTest();
  const steps = { runTests: failingOnMain(['old.test.mjs']).runTests, runOnBase: (_, __, ___, of) => runHanging(repo, of), next: () => assert.fail('it moved on') };
  const ended = assert.rejects(gate('land', steps, task), refused(RULES.land));
  await up;
  end('closed');
  await Promise.all([ended, gone]);
});

test("a failed read of the task's file ends nothing", async () => {
  const { end, task } = watchedTask();
  let readable = false;
  const read = Promise.withResolvers();
  const lost = () => {
    if (readable) return null;
    read.resolve(null);
    throw Object.assign(new Error('item.json: too many open files'), { code: 'EMFILE' });
  };
  assert.equal(await gate('land', { runTests: async () => { end('closed'); await read.promise; readable = true; return { ok: true, pass: 1 }; } }, { ...task, lost }), 'moved on');
});

test('a task that stops wanting its land once main has moved ends nothing: the land finishes', async () => {
  const { end, task } = watchedTask();
  const heard = Promise.withResolvers();
  const next = async () => { end('closed'); await heard.promise; return 'landed'; };
  let closed = false;
  const lost = () => { const why = task.lost(); if (why) { closed = true; heard.resolve(null); } return why; };
  assert.equal(await gate('land', { ...passing(), next }, { ...task, lost }), 'landed');
  assert.equal(closed, true);
});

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
    assert.equal(await apart(() => gate('push', steps, task)), 'moved on');
    await assert.rejects(apart(() => gate('push', steps, { ...task, lost: () => 'closed' })), /not pushed: #1 was closed/);
  }, { say: () => {} });
});

test("a push that failed keeps its own error on a task closed meanwhile: its land is on the base already", async () => {
  const pushFailed = Object.assign(new Error("main didn't reach origin"), { pushFailed: 'refused' });
  let why = null;
  await assert.rejects(gate('land', { ...passing(), next: () => { why = 'closed'; throw pushFailed; } }, { lost: () => why }), pushFailed);
});
