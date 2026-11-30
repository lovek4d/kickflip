// docs/adr/2026-11-30-1300-a-forks-hub-files-a-merge-upstream-task-for-each-new-release.md: a Merge upstream task lands
// its branch's merge of the tag as a merge commit; every other land still squashes.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { landInTurn } from './worktree.mjs';
import { tempDir } from '../shared/temp-dir.mjs';

function home(t) {
  const dir = tempDir('land-upstream-');
  const old = process.env.HOME;
  process.env.HOME = dir;
  t.after(() => { process.env.HOME = old; });
  return dir;
}
const git = (cwd, ...args) => {
  const r = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
};
const commit = (dir, file, text, subject) => { fs.writeFileSync(path.join(dir, file), text); git(dir, 'add', '-A'); git(dir, 'commit', '--quiet', '-m', subject); };
const parents = (repo, ref) => git(repo, 'log', '-1', '--format=%P', ref).split(' ').filter(Boolean);
const quiet = { say: () => {}, runTests: () => ({ ok: true, pass: 1 }) };
const marked = (tag) => ({ ticket: null, refs: ['#7'], cites: () => null, upstream: { tag, title: `chore: merge upstream ${tag}` } });

// A fork's checkout: upstream's line (branch up) tagged v0.5.0, the fork's own commit on main, and a task's worktree off
// main that merged the tag and fixed something after.
function fork(dir) {
  const repo = path.join(dir, 'repo');
  fs.mkdirSync(repo);
  git(repo, 'init', '--quiet', '-b', 'main');
  git(repo, 'config', 'user.name', 'Test');
  git(repo, 'config', 'user.email', 'test@example.com');
  commit(repo, 'a.txt', 'a\n', 'chore: start');
  git(repo, 'branch', 'up');
  git(repo, 'switch', '--quiet', 'up');
  commit(repo, 'u.txt', 'upstream 1\n', 'feat: upstream work (#11)\n\nRefs: #11');
  git(repo, 'tag', 'v0.5.0');
  git(repo, 'switch', '--quiet', 'main');
  commit(repo, 'f.txt', 'fork\n', 'feat: the fork\'s own change');
  const tree = { path: path.join(dir, 'wt'), branch: 'M1', repo, base: 'main', ref: 'M1' };
  git(repo, 'worktree', 'add', '--quiet', '-b', 'M1', tree.path, 'main');
  git(tree.path, 'merge', '--quiet', '--no-edit', 'v0.5.0');
  commit(tree.path, 'fix.txt', 'fixed\n', 'fix: keep the fork working on upstream');
  return tree;
}

test('a marked Merge upstream task lands the merge with main and the tag as parents, so the next release merges from that tag', async (t) => {
  const tree = fork(home(t));
  const { repo } = tree;
  commit(repo, 'g.txt', 'main moved\n', 'feat: main moved meanwhile');
  const main = git(repo, 'rev-parse', 'main');
  const tag = git(repo, 'rev-parse', 'v0.5.0^{commit}');
  await landInTurn({ ...tree, commit: marked('v0.5.0') }, quiet);
  const landed = git(repo, 'rev-parse', 'main');
  assert.deepEqual(parents(repo, landed), [main, tag]);
  assert.equal(git(repo, 'log', '-1', '--format=%B', landed), 'chore: merge upstream v0.5.0\n\nRefs: #7');
  for (const file of ['u.txt', 'f.txt', 'g.txt', 'fix.txt']) assert.ok(git(repo, 'ls-tree', '--name-only', landed, file), `${file} landed`);
  git(repo, 'merge-base', '--is-ancestor', tag, 'main');

  git(repo, 'switch', '--quiet', 'up');
  commit(repo, 'u.txt', 'upstream 2\n', 'feat: more upstream work (#12)');
  git(repo, 'tag', 'v0.6.0');
  git(repo, 'switch', '--quiet', 'main');
  assert.equal(git(repo, 'merge-base', 'main', 'v0.6.0'), tag, "the second release's merge starts at the first tag");
});

test('an unmarked task still squashes, merge or not', async (t) => {
  const tree = fork(home(t));
  const main = git(tree.repo, 'rev-parse', 'main');
  await landInTurn(tree, quiet);
  assert.deepEqual(parents(tree.repo, 'main'), [main]);
});

test("a marked task still refuses a conflict with main, and a branch that hasn't merged its tag", async (t) => {
  const tree = fork(home(t));
  commit(tree.repo, 'fix.txt', 'main wrote this\n', 'feat: main moved on the same file');
  await assert.rejects(landInTurn({ ...tree, commit: marked('v0.5.0') }, quiet), /conflicts in fix\.txt/);
  await assert.rejects(landInTurn({ ...tree, commit: marked('v0.4.0') }, quiet), /v0\.4\.0 isn't a tag in/);
  git(tree.repo, 'switch', '--quiet', 'up');
  commit(tree.repo, 'u.txt', 'later\n', 'feat: later upstream');
  git(tree.repo, 'tag', 'v0.7.0');
  git(tree.repo, 'switch', '--quiet', 'main');
  await assert.rejects(landInTurn({ ...tree, commit: marked('v0.7.0') }, quiet), /M1 hasn't merged v0\.7\.0; run git merge v0\.7\.0/);

  // Settled as the task's notes say, by merging main into the branch, the land keeps main and the tag as parents.
  spawnSync('git', ['-C', tree.path, 'merge', '--quiet', '--no-edit', 'main'], { encoding: 'utf8' });
  commit(tree.path, 'fix.txt', 'both\n', 'fix: settle the change on main');
  const main = git(tree.repo, 'rev-parse', 'main');
  await landInTurn({ ...tree, commit: marked('v0.5.0') }, quiet);
  assert.deepEqual(parents(tree.repo, 'main'), [main, git(tree.repo, 'rev-parse', 'v0.5.0^{commit}')]);
  assert.equal(git(tree.repo, 'show', 'main:fix.txt'), 'both');
});
