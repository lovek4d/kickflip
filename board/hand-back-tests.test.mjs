import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { at, git, commit, scratchRepo, stubTests, boardWorktree, onHome, onOrch, record, itemOf, read, write } from './board-fixture.mjs';
import { testTurn } from './test-runs.mjs';

// [A hand-back runs the change's own tests and the repo checks](../docs/adr/2026-12-22-0515-a-hand-back-runs-the-changes-own-tests-and-the-repo-checks.md)

// A timer call, built from parts so this file's own source holds none (board/timer-free.test.mjs).
const TIMER = ['set', 'Timeout'].join('');
// The scratch repo's guard: a test that reads every test file, importing none of them, as the repo's guards do, so a
// change reaches it only through the test map's checks.
const GUARD = `import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
test('no test file waits on a timer', () => {
  const files = execFileSync('git', ['-C', root, 'ls-files', '--cached', '--others', '--exclude-standard', '*.test.mjs'], { encoding: 'utf8' }).split('\\n').filter(Boolean);
  assert.deepEqual(files.filter((f) => fs.readFileSync(path.join(root, f), 'utf8').includes('set' + 'Timeout(')), []);
});
`;
// A repo with the guard among its checks, and a test of shared/lib.mjs that only a change to the module reaches.
const guarded = () => {
  const repo = scratchRepo();
  commit(repo, 'board/timer-free.test.mjs', GUARD);
  commit(repo, 'board/test-map.json', JSON.stringify({ checks: ['board/timer-free.test.mjs'] }));
  commit(repo, 'shared/lib.test.mjs', "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { a } from './lib.mjs';\ntest('a is one', () => assert.equal(a, 1));\n");
  return repo;
};
// A repo with a test script of its own, which runs whole.
const scripted = () => {
  const repo = scratchRepo();
  stubTests(repo);
  commit(repo, 'later.txt', 'base\n');
  return repo;
};
const QUICK = "import test from 'node:test';\ntest('quick', () => {});\n";
// The card's build started on repo, with a change, {file: text}, committed and a judgment call to hand back.
/** @param {string} repo @param {Record<string, string>} [change] */
const started = async (repo, change = { 'board/quick.test.mjs': QUICK }) => {
  assert.equal((await onOrch('builder', 'start', 'w/A1', '--worktree', '--repo', repo)).code, 0);
  for (const [file, text] of Object.entries(change)) commit(boardWorktree(), file, text, 'feat: change\n\nRefs: A1');
  assert.equal((await onOrch('builder', 'call', 'w/A1', 'Kept the old name')).code, 0);
};
const done = () => onOrch('builder', 'done', 'w/A1', '--summary', 'Built it.');
const verified = () => onOrch('builder', 'verified', 'w/A1', '--note', 'Checked.');

test("a hand-back runs the repo's checks and the change's own tests and nothing else, and its land then runs the full set on a main that never moved", async () => {
  const repo = guarded();
  await started(repo, { 'shared/lib.mjs': 'export const a = 1; // one\n', 'board/quick.test.mjs': QUICK });
  const handed = await done();
  assert.equal(handed.code, 0, handed.err);
  assert.match(handed.out, /^testing the repo's checks and the change's own tests, 2 test files; the land runs the rest$/m);
  assert.match(handed.out, /tests passed: 2/);
  assert.match(handed.out, /^handed back: /m);
  assert.equal(git(repo, 'for-each-ref', 'refs/kickflip'), '', 'it marks nothing tested');
  const landed = await verified();
  assert.equal(landed.code, 0, landed.err);
  assert.equal(landed.out.includes('not testing it again'), false, landed.out);
  assert.match(landed.out, /tests passed: 3/);
  assert.equal(itemOf().lane, 'done');
});

test('a check that fails refuses the hand-back, naming it, and the build stays with its builder', async () => {
  const repo = guarded();
  await started(repo, { 'board/slow.test.mjs': `import test from 'node:test';\ntest('slow', () => new Promise((done) => ${TIMER}(done, 1)));\n` });
  const refused = await done();
  assert.equal(refused.code, 1, refused.out);
  assert.match(refused.err, /^tests failed in .* \(1 failing\); nothing was handed back/);
  assert.match(refused.err, /board\/timer-free\.test\.mjs/);
  assert.deepEqual([record().done, record().handed_back, itemOf().next], [undefined, undefined, 'Old']);
});

test("a check already failing where the branch left main doesn't hold the hand-back, though main has fixed it since", async () => {
  const repo = guarded();
  commit(repo, 'board/old.test.mjs', `import test from 'node:test';\ntest('old', () => new Promise((done) => ${TIMER}(done, 1)));\n`);
  await started(repo);
  commit(repo, 'board/old.test.mjs', QUICK);
  const handed = await done();
  assert.equal(handed.code, 0, handed.err);
  assert.match(handed.out, /board\/timer-free\.test\.mjs fail on the base too/);
});

test('a hand-back takes no test turn and leaves its branch where it is, behind a main that moved', async (t) => {
  onHome(t);
  const repo = guarded();
  await started(repo);
  commit(repo, 'later.txt', 'main moved\n');
  const before = git(boardWorktree(), 'rev-parse', 'HEAD');
  // Another run holds the host's one turn throughout.
  const held = Promise.withResolvers();
  const turn = Promise.withResolvers();
  const ahead = testTurn('#9', () => { turn.resolve(null); return held.promise; }, { slots: 1 });
  await turn.promise;
  const handed = await done();
  held.resolve(null);
  await ahead;
  assert.equal(handed.code, 0, handed.err);
  assert.equal(git(boardWorktree(), 'rev-parse', 'HEAD'), before);
  const landed = await verified();
  assert.equal(landed.code, 0, landed.err);
  assert.ok(landed.out.includes('rebased me/orch/a1 onto main'), landed.out);
});

test("a land that fails a test the hand-back didn't run resumes the builder with the failing test and its file, the thread and card keeping the first line", async () => {
  const repo = guarded();
  await started(repo, { 'shared/lib.mjs': 'export const a = 2;\n' });
  const handed = await done();
  assert.equal(handed.code, 0, handed.err);
  // A build the board launched, its card In Progress.
  write(at('waves', 'w', 'agents', 'A1.json'), { ...record(), session: { id: 's9', pid: null, log: 's9.log' } });
  const wave = read(at('waves', 'w', 'wave.json'));
  write(at('waves', 'w', 'wave.json'), { ...wave, items: wave.items.map((i) => (i.id === 'A1' ? { ...i, lane: 'progress' } : i)) });
  const refused = await verified();
  assert.equal(refused.code, 1, refused.out);
  const [news] = record().news;
  assert.equal(news.from, 'land');
  assert.match(news.text, /^tests failed in .* \(1 failing\); nothing landed\na is one\n .*shared\/lib\.test\.mjs:/);
  const [first] = news.text.split('\n');
  assert.deepEqual([record().rerun.text, itemOf().land.reason], [`Its land failed: ${first}`, first]);
});

// A repo's own test script runs whole, so its hand-back is a land's run: in a turn, rebased, and marked tested.
test("a hand-back in a repo with its own test script waits in the lands' line, as a check, rebases once its turn starts, and its land runs no tests", async (t) => {
  onHome(t);
  const repo = scripted();
  await started(repo);
  let release;
  const ahead = testTurn('#9', () => new Promise((resolve) => { release = resolve; }), {});
  // The hand-back's ask joins the line behind #9's run: main moves there, and #9's run ends.
  let ask;
  const { renameSync } = fs;
  const mocked = t.mock.method(fs, 'renameSync', (from, to) => {
    renameSync(from, to);
    if (ask || !String(to).includes('landtest.queue')) return;
    ask = JSON.parse(fs.readFileSync(to, 'utf8'));
    commit(repo, 'later.txt', 'main moved\n');
    release();
  });
  const handed = await done();
  mocked.mock.restore();
  await ahead;
  assert.equal(handed.code, 0, handed.err);
  assert.deepEqual([ask.key, ask.check, ask.blocked], ['w/A1', true, false]);
  assert.ok(handed.out.includes('rebased me/orch/a1 onto main'), handed.out);
  assert.ok(handed.out.includes('.kickflip/test passed'), handed.out);
  const landed = await verified();
  assert.equal(landed.code, 0, landed.err);
  assert.ok(landed.out.includes('was tested on main as it is now; not testing it again'), landed.out);
  assert.equal(landed.out.includes('.kickflip/test passed'), false, landed.out);
});

test('in a repo with its own test script, a branch that conflicts with main is refused before the script runs, naming the files, and nothing is handed back', async () => {
  const repo = scripted();
  await started(repo, { 'shared.txt': 'branch\n' });
  commit(repo, 'shared.txt', 'main\n');
  const refused = await done();
  assert.equal(refused.code, 1, refused.out);
  assert.match(refused.err, /rebasing me\/orch\/a1 onto main conflicts in shared\.txt; resolve it in .* and run builder done again/);
  assert.equal(refused.out.includes('.kickflip/test passed'), false, refused.out);
  assert.deepEqual([record().done, record().handed_back, itemOf().next], [undefined, undefined, 'Old']);
  assert.equal(git(repo, 'for-each-ref', 'refs/kickflip'), '');
  assert.equal(git(boardWorktree(), 'status', '--porcelain'), '');
});

test('in a repo with its own test script, a branch already on main is not rewritten by its hand-back, and a main that moves after it is tested again', async () => {
  const repo = scripted();
  await started(repo);
  const before = git(boardWorktree(), 'rev-parse', 'HEAD');
  const handed = await done();
  assert.equal(handed.code, 0, handed.err);
  assert.equal(git(boardWorktree(), 'rev-parse', 'HEAD'), before);
  commit(repo, 'later.txt', 'main moved\n');
  const landed = await verified();
  assert.equal(landed.code, 0, landed.err);
  assert.ok(landed.out.includes('rebased me/orch/a1 onto main'), landed.out);
  assert.ok(landed.out.includes('.kickflip/test passed'), landed.out);
});
