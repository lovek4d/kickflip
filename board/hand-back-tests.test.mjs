import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { git, commit, scratchRepo, boardWorktree, onHome, onOrch, record, itemOf } from './board-fixture.mjs';
import { testTurn } from './test-runs.mjs';

// [A build hands back only once its land's tests pass](../docs/adr/2026-12-10-1303-a-build-hands-back-only-once-its-lands-tests-pass.md)

// A timer call, built from parts so this file's own source holds none (board/timer-free.test.mjs).
const TIMER = ['set', 'Timeout'].join('');
// The scratch repo's guard: a test that reads every test file, importing none of them, as the repo's guards do, so a
// change reaches it only through the test map's core.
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
const guarded = () => {
  const repo = scratchRepo();
  commit(repo, 'board/timer-free.test.mjs', GUARD);
  commit(repo, 'board/test-map.json', JSON.stringify({ core: ['board/timer-free.test.mjs'] }));
  return repo;
};

test("a build's hand-back runs the tests its land will run: a timer wait in a new test is refused naming the guard, the build stays with its builder, and once it passes the land doesn't test it again", async () => {
  const repo = guarded();
  assert.equal((await onOrch('builder', 'start', 'w/A1', '--worktree', '--repo', repo)).code, 0);
  commit(boardWorktree(), 'board/slow.test.mjs', `import test from 'node:test';\ntest('slow', () => new Promise((done) => ${TIMER}(done, 1)));\n`, 'feat: slow\n\nRefs: A1');
  assert.equal((await onOrch('builder', 'call', 'w/A1', 'Kept the old name')).code, 0);
  const refused = await onOrch('builder', 'done', 'w/A1', '--summary', 'Built it.');
  assert.equal(refused.code, 1, refused.out);
  assert.match(refused.err, /^tests failed in .* \(1 failing\); nothing was handed back/);
  assert.match(refused.err, /board\/timer-free\.test\.mjs/);
  assert.deepEqual([record().done, record().handed_back, itemOf().next], [undefined, undefined, 'Old']);
  assert.equal(git(repo, 'for-each-ref', 'refs/kickflip'), '');

  commit(boardWorktree(), 'board/slow.test.mjs', "import test from 'node:test';\ntest('quick', () => {});\n", 'fix: quick\n\nRefs: A1');
  const handed = await onOrch('builder', 'done', 'w/A1', '--summary', 'Built it.');
  assert.equal(handed.code, 0, handed.err);
  assert.match(handed.out, /^handed back: /m);
  assert.match(handed.out, /tests passed: 2/);
  const main = git(repo, 'rev-parse', 'main');
  const verified = await onOrch('builder', 'verified', 'w/A1', '--note', 'The old name holds.');
  assert.equal(verified.code, 0, verified.err);
  assert.ok(verified.out.includes('me/orch/a1 was tested on main as it is now; not testing it again'), verified.out);
  assert.equal(verified.out.includes('tests passed'), false, verified.out);
  assert.notEqual(git(repo, 'rev-parse', 'main'), main);
  assert.equal(itemOf().lane, 'done');
});

// [A hand-back rebases onto its base when its test turn starts](../docs/adr/2026-12-19-0900-a-hand-back-rebases-onto-its-base-when-its-test-turn-starts.md)
const QUICK = "import test from 'node:test';\ntest('quick', () => {});\n";
const started = async (repo) => {
  assert.equal((await onOrch('builder', 'start', 'w/A1', '--worktree', '--repo', repo)).code, 0);
  commit(boardWorktree(), 'board/quick.test.mjs', QUICK, 'feat: quick\n\nRefs: A1');
  assert.equal((await onOrch('builder', 'call', 'w/A1', 'Kept the old name')).code, 0);
};

test('a branch behind main hands back on main as it is, and its land runs no tests', async () => {
  const repo = guarded();
  await started(repo);
  commit(repo, 'later.txt', 'main moved\n');
  const handed = await onOrch('builder', 'done', 'w/A1', '--summary', 'Built it.');
  assert.equal(handed.code, 0, handed.err);
  assert.ok(handed.out.includes('rebased me/orch/a1 onto main'), handed.out);
  assert.equal(git(repo, 'merge-base', '--is-ancestor', 'main', 'me/orch/a1') === '', true);
  const verified = await onOrch('builder', 'verified', 'w/A1', '--note', 'Checked.');
  assert.equal(verified.code, 0, verified.err);
  assert.ok(verified.out.includes('was tested on main as it is now; not testing it again'), verified.out);
  assert.equal(verified.out.includes('tests passed'), false, verified.out);
});

// [Every test run on the host waits in one line](../docs/adr/2026-12-22-0420-every-test-run-on-the-host-waits-in-one-line.md)
test("a hand-back waits in the lands' own line, as a check, and rebases onto main as it is once its turn starts", async (t) => {
  onHome(t);
  const repo = guarded();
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
  const handed = await onOrch('builder', 'done', 'w/A1', '--summary', 'Built it.');
  mocked.mock.restore();
  await ahead;
  assert.equal(handed.code, 0, handed.err);
  assert.deepEqual([ask.key, ask.check, ask.blocked], ['w/A1', true, false]);
  assert.ok(handed.out.includes('rebased me/orch/a1 onto main'), handed.out);
  assert.equal(git(repo, 'merge-base', '--is-ancestor', 'main', 'me/orch/a1'), '');
});

test('a branch that conflicts with main is refused before any test runs, naming the files, and nothing is handed back', async () => {
  const repo = guarded();
  assert.equal((await onOrch('builder', 'start', 'w/A1', '--worktree', '--repo', repo)).code, 0);
  commit(boardWorktree(), 'shared.txt', 'branch\n', 'feat: shared\n\nRefs: A1');
  assert.equal((await onOrch('builder', 'call', 'w/A1', 'Kept the old name')).code, 0);
  commit(repo, 'shared.txt', 'main\n');
  const refused = await onOrch('builder', 'done', 'w/A1', '--summary', 'Built it.');
  assert.equal(refused.code, 1, refused.out);
  assert.match(refused.err, /rebasing me\/orch\/a1 onto main conflicts in shared\.txt; resolve it in .* and run builder done again/);
  assert.equal(refused.out.includes('tests passed'), false, refused.out);
  assert.deepEqual([record().done, record().handed_back, itemOf().next], [undefined, undefined, 'Old']);
  assert.equal(git(repo, 'for-each-ref', 'refs/kickflip'), '');
  assert.equal(git(boardWorktree(), 'status', '--porcelain'), '');
});

test('a branch already on main is not rewritten by its hand-back', async () => {
  const repo = guarded();
  await started(repo);
  const before = git(boardWorktree(), 'rev-parse', 'HEAD');
  const handed = await onOrch('builder', 'done', 'w/A1', '--summary', 'Built it.');
  assert.equal(handed.code, 0, handed.err);
  assert.equal(handed.out.includes('rebased'), false, handed.out);
  assert.equal(git(boardWorktree(), 'rev-parse', 'HEAD'), before);
});

test('a hand-back whose main moved before the land is tested again on main as it is', async () => {
  const repo = guarded();
  assert.equal((await onOrch('builder', 'start', 'w/A1', '--worktree', '--repo', repo)).code, 0);
  commit(boardWorktree(), 'board/quick.test.mjs', "import test from 'node:test';\ntest('quick', () => {});\n", 'feat: quick\n\nRefs: A1');
  assert.equal((await onOrch('builder', 'call', 'w/A1', 'Kept the old name')).code, 0);
  assert.equal((await onOrch('builder', 'done', 'w/A1', '--summary', 'Built it.')).code, 0);
  commit(repo, 'later.txt', 'main moved\n');
  const verified = await onOrch('builder', 'verified', 'w/A1', '--note', 'Checked.');
  assert.equal(verified.code, 0, verified.err);
  assert.ok(verified.out.includes('rebased me/orch/a1 onto main'), verified.out);
  assert.match(verified.out, /tests passed: 2/);
});
