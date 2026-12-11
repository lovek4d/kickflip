// A worktree the board makes, re-attaches or runs a land's or a check's tests in links node_modules to the checkout it
// was made from, so its tests and type check see the packages that checkout installed
// (board/node-modules-link.mjs linkNodeModules).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { onHome, scratchRepo, git, commit, write } from './board-fixture.mjs';
import { makeWorktree, worktreePath } from './worktree.mjs';
import { onCheckout, passTests } from './test-runs.mjs';

// A repo with node_modules installed and ignored the common way, "node_modules/", which matches a folder only.
function installedRepo() {
  const repo = scratchRepo();
  commit(repo, '.gitignore', 'node_modules/\n');
  write(path.join(repo, 'node_modules', 'dep', 'index.js'), 'export default 1;\n');
  return repo;
}

test("a worktree links node_modules to its checkout's, ignored by git, and removing it keeps the checkout's", (t) => {
  const repo = installedRepo();
  onHome(t);
  const made = makeWorktree('A1', { repo });
  const link = path.join(made.path, 'node_modules');
  assert.ok(fs.lstatSync(link).isSymbolicLink());
  assert.equal(fs.realpathSync(link), fs.realpathSync(path.join(repo, 'node_modules')));
  assert.equal(git(made.path, 'status', '--porcelain'), '', 'the link is no change to land');
  git(repo, 'worktree', 'remove', made.path);
  assert.ok(fs.existsSync(path.join(repo, 'node_modules', 'dep', 'index.js')));
});

test('a worktree of a checkout with no node_modules has none', (t) => {
  const repo = scratchRepo();
  onHome(t);
  const made = makeWorktree('A1', { repo });
  assert.equal(fs.existsSync(path.join(made.path, 'node_modules')), false);
});

test("the base checkout a land reruns tests on links node_modules too, and its removal keeps the checkout's", async (t) => {
  const repo = installedRepo();
  onHome(t);
  const seen = await onCheckout(repo, 'main', 'to test', (dir) => fs.realpathSync(path.join(dir, 'node_modules')));
  assert.equal(seen, fs.realpathSync(path.join(repo, 'node_modules')));
  assert.ok(fs.existsSync(path.join(repo, 'node_modules', 'dep', 'index.js')));
});

// A worktree git made with no link, as the board made every one before it linked them.
function unlinkedWorktree(repo) {
  const tree = worktreePath(undefined, 'A1');
  git(repo, 'worktree', 'add', '--quiet', '-b', 'A1', tree, 'main');
  return tree;
}

test("a worktree made with no link gets one at its land's tests, before they run", async (t) => {
  const repo = installedRepo();
  onHome(t);
  const tree = unlinkedWorktree(repo);
  let seen = null;
  await passTests(tree, { say: () => {}, outcome: 'nothing landed', bumped: true, report: undefined, onBaseRun: undefined, wait: undefined, runTests: async (dir) => { seen = fs.realpathSync(path.join(dir, 'node_modules')); return { ok: true, pass: 1, fail: 0 }; } });
  assert.equal(seen, fs.realpathSync(path.join(repo, 'node_modules')));
  assert.equal(git(tree, 'status', '--porcelain'), '');
});

test('a re-attached worktree made with no link gets one', (t) => {
  const repo = installedRepo();
  onHome(t);
  const tree = unlinkedWorktree(repo);
  commit(tree, 'work.txt', 'kept\n');
  const made = makeWorktree('A1', { repo, reattach: true });
  assert.ok(made.reattached);
  assert.equal(fs.realpathSync(path.join(made.path, 'node_modules')), fs.realpathSync(path.join(repo, 'node_modules')));
});
