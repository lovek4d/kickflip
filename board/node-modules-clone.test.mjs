// A worktree the board makes, re-attaches or runs a land's or a check's tests in has its own copy of the node_modules of
// the checkout it was made from, so its tests and type check see the packages that checkout installed and an install in
// the worktree leaves the checkout's alone (board/node-modules-clone.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { onHome, scratchRepo, git, commit, write } from './board-fixture.mjs';
import { makeWorktree, worktreePath } from './worktree.mjs';
import { onCheckout, passTests } from './test-runs.mjs';
import { followFolder, makeBase, newBase } from '../hub/base-worktree.mjs';

// A repo with node_modules installed and ignored the common way, "node_modules/", which matches a folder only.
function installedRepo() {
  const repo = scratchRepo();
  commit(repo, '.gitignore', 'node_modules/\n');
  write(path.join(repo, 'node_modules', 'dep', 'index.js'), 'export default 1;\n');
  return repo;
}

const isOwnFolder = (dir) => fs.lstatSync(path.join(dir, 'node_modules')).isDirectory();
const has = (dir, ...file) => fs.existsSync(path.join(dir, 'node_modules', ...file));
const leftovers = (dir) => fs.readdirSync(dir).filter((f) => f.startsWith('node_modules.'));
const run = (tree) => passTests(tree, { say: () => {}, outcome: 'nothing landed', report: undefined, onBaseRun: undefined, runTests: async () => ({ ok: true, pass: 1, fail: 0 }) });

// A worktree git made with nothing in it for node_modules.
function bareWorktree(repo) {
  const tree = worktreePath(undefined, 'A1');
  git(repo, 'worktree', 'add', '--quiet', '-b', 'A1', tree, 'main');
  return tree;
}

test("a worktree gets its own copy of its checkout's node_modules, ignored by git, and removing it keeps the checkout's", async (t) => {
  const repo = installedRepo();
  write(path.join(repo, 'pkgs', 'ws', 'index.js'), 'export default 2;\n');
  fs.symlinkSync(path.join('..', 'pkgs', 'ws'), path.join(repo, 'node_modules', 'ws'));
  onHome(t);
  const made = await makeWorktree('A1', { repo });
  assert.ok(isOwnFolder(made.path));
  assert.ok(has(made.path, 'dep', 'index.js'));
  assert.equal(fs.readlinkSync(path.join(made.path, 'node_modules', 'ws')), path.join('..', 'pkgs', 'ws'), 'a link inside stays a link');
  assert.deepEqual(leftovers(made.path), []);
  fs.rmSync(path.join(made.path, 'pkgs'), { recursive: true, force: true });
  git(made.path, 'checkout', '--quiet', '.');
  assert.equal(git(made.path, 'status', '--porcelain'), '', 'the copy is no change to land');
  git(repo, 'worktree', 'remove', made.path);
  assert.ok(has(repo, 'dep', 'index.js'));
});

test("a checkout whose node_modules is itself a link gives the worktree a folder, not the link", async (t) => {
  const repo = installedRepo();
  const kept = path.join(repo, '.git', 'modules-kept');
  fs.renameSync(path.join(repo, 'node_modules'), kept);
  fs.symlinkSync(kept, path.join(repo, 'node_modules'));
  onHome(t);
  const made = await makeWorktree('A1', { repo });
  assert.ok(isOwnFolder(made.path));
  assert.ok(has(made.path, 'dep', 'index.js'));
});

test('a worktree of a checkout with no node_modules has none', async (t) => {
  const repo = scratchRepo();
  onHome(t);
  const made = await makeWorktree('A1', { repo });
  assert.equal(fs.existsSync(path.join(made.path, 'node_modules')), false);
});

test("the base checkout a land reruns tests on has its own copy too, and its removal keeps the checkout's", async (t) => {
  const repo = installedRepo();
  onHome(t);
  const seen = await onCheckout(repo, 'main', 'to test', (dir) => ({ dir, own: isOwnFolder(dir), dep: has(dir, 'dep', 'index.js') }));
  assert.deepEqual([seen.own, seen.dep], [true, true]);
  assert.equal(fs.existsSync(seen.dir), false);
  assert.ok(has(repo, 'dep', 'index.js'));
});

test("a worktree with no node_modules gets the copy at its land's tests", async (t) => {
  const repo = installedRepo();
  onHome(t);
  const tree = bareWorktree(repo);
  await run(tree);
  assert.ok(isOwnFolder(tree));
  assert.equal(git(tree, 'status', '--porcelain'), '');
});

test("the board's old link is replaced by a copy at the next tests", async (t) => {
  const repo = installedRepo();
  onHome(t);
  const tree = bareWorktree(repo);
  fs.symlinkSync(path.join(fs.realpathSync(repo), 'node_modules'), path.join(tree, 'node_modules'));
  await run(tree);
  assert.ok(isOwnFolder(tree));
  assert.ok(has(repo, 'dep', 'index.js'));
});

test('a link to anywhere else stays', async (t) => {
  const repo = installedRepo();
  onHome(t);
  const tree = bareWorktree(repo);
  const elsewhere = path.join(repo, '.git', 'elsewhere');
  fs.mkdirSync(elsewhere);
  fs.symlinkSync(elsewhere, path.join(tree, 'node_modules'));
  await run(tree);
  assert.equal(fs.readlinkSync(path.join(tree, 'node_modules')), elsewhere);
});

test("the board's old link goes when the checkout has no node_modules left", async (t) => {
  const repo = installedRepo();
  onHome(t);
  const tree = bareWorktree(repo);
  fs.symlinkSync(path.join(fs.realpathSync(repo), 'node_modules'), path.join(tree, 'node_modules'));
  fs.rmSync(path.join(repo, 'node_modules'), { recursive: true });
  await run(tree);
  assert.equal(fs.lstatSync(path.join(tree, 'node_modules'), { throwIfNoEntry: false }), undefined);
});

test('a copy stopped midway is made again, and what it left goes', async (t) => {
  const repo = installedRepo();
  onHome(t);
  const tree = bareWorktree(repo);
  const gone = spawnSync(process.execPath, ['-e', '']).pid;
  write(path.join(tree, `node_modules.cloning-${gone}`, 'half'), '');
  await run(tree);
  assert.ok(has(tree, 'dep', 'index.js'));
  assert.equal(has(tree, 'half'), false);
  assert.deepEqual(leftovers(tree), []);
});

test('a copy that fails leaves no worktree behind, and the next build makes it', async (t) => {
  const repo = installedRepo();
  onHome(t);
  const file = path.join(repo, 'node_modules', 'dep', 'index.js');
  fs.chmodSync(file, 0);
  await assert.rejects(() => makeWorktree('A1', { repo }), /could not copy node_modules/);
  fs.chmodSync(file, 0o644);
  assert.ok(has((await makeWorktree('A1', { repo })).path, 'dep', 'index.js'));
});

test('a re-attached worktree gets the copy in place of the old link', async (t) => {
  const repo = installedRepo();
  onHome(t);
  const tree = bareWorktree(repo);
  fs.symlinkSync(path.join(fs.realpathSync(repo), 'node_modules'), path.join(tree, 'node_modules'));
  commit(tree, 'work.txt', 'kept\n');
  const made = await makeWorktree('A1', { repo, reattach: true });
  assert.ok(made.reattached);
  assert.ok(isOwnFolder(made.path));
});

test("a board's base worktree on the owner's folder has the copy, and following the folder replaces an old link", async (t) => {
  const repo = installedRepo();
  onHome(t);
  const base = await makeBase(newBase('orch', repo, { folder: true }), { ref: 'refs/heads/main' });
  assert.ok(isOwnFolder(base.path));
  fs.rmSync(path.join(base.path, 'node_modules'), { recursive: true });
  fs.symlinkSync(path.join(fs.realpathSync(repo), 'node_modules'), path.join(base.path, 'node_modules'));
  await followFolder(base, 'main');
  assert.ok(isOwnFolder(base.path));
});

test("npm ci in a worktree leaves the checkout's packages in place", async (t) => {
  const repo = scratchRepo();
  onHome(t);
  const npm = (cwd, ...args) => execFileSync('npm', [...args, '--offline', '--no-audit', '--no-fund'], { cwd, encoding: 'utf8', stdio: 'pipe' });
  write(path.join(repo, 'vendor', 'dep', 'package.json'), { name: 'dep', version: '1.0.0' });
  write(path.join(repo, 'vendor', 'dep', 'index.js'), 'module.exports = 1;\n');
  npm(path.join(repo, 'vendor'), 'pack', './dep');
  write(path.join(repo, 'package.json'), { name: 'app', version: '1.0.0', dependencies: { dep: 'file:vendor/dep-1.0.0.tgz' } });
  npm(repo, 'install');
  write(path.join(repo, '.gitignore'), 'node_modules/\n');
  git(repo, 'add', '.gitignore', 'package.json', 'package-lock.json', 'vendor');
  git(repo, 'commit', '--quiet', '-m', 'app');
  const made = await makeWorktree('A1', { repo });
  npm(made.path, 'ci');
  assert.ok(has(made.path, 'dep', 'index.js'));
  assert.ok(has(repo, 'dep', 'index.js'), "the checkout's packages are still there");
});
