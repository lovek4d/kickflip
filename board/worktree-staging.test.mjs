// A worktree is built off to the side under a uuid and moved into place whole, so a cut-off build never leaves its
// real path half-written, and the next build clears what the cut-off one left (board/worktree.mjs makeWorktree).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { home, onHome, scratchRepo, git, write } from './board-fixture.mjs';
import { makeWorktree, worktreePath, worktreesDir } from './worktree.mjs';

const staging = () => path.join(worktreesDir(), '.staging');
const listedPaths = (repo) => git(repo, 'worktree', 'list', '--porcelain').split('\n').filter((l) => l.startsWith('worktree ')).map((l) => fs.realpathSync.native(l.slice('worktree '.length)));
const deadPid = () => spawnSync('true').pid;

// What a build cut off by a kill leaves under .staging/<uuid>: a detached worktree git still lists, locked as
// "initializing", with no index and half its files never written. onBranch: cut off after its switch, before its move.
function cutOffBuild(repo, id, { pid = deadPid(), onBranch = false } = {}) {
  const uuid = '00000000-0000-4000-8000-000000000000';
  const dir = path.join(staging(), uuid);
  write(path.join(dir, 'card.json'), { id, repo, branch: id, ref: 'refs/heads/main', pid });
  const tree = path.join(dir, id);
  git(repo, 'worktree', 'add', '--quiet', '--detach', tree, 'main');
  if (onBranch) git(tree, 'switch', '--quiet', '-c', id);
  const admin = path.resolve(tree, git(tree, 'rev-parse', '--git-dir'));
  fs.writeFileSync(path.join(admin, 'locked'), 'initializing');
  fs.rmSync(path.join(admin, 'index'));
  fs.writeFileSync(path.join(admin, 'index.lock'), '');
  fs.rmSync(path.join(tree, 'shared'), { recursive: true });
  fs.writeFileSync(path.join(tree, 'ok.test.mjs'), '');
  return dir;
}

test('a worktree is built off to the side and moved into place whole, on its branch, leaving nothing under staging', (t) => {
  const repo = scratchRepo();
  onHome(t);
  const made = makeWorktree('A1', { repo });
  assert.equal(made.path, worktreePath(undefined, 'A1'));
  assert.equal(git(made.path, 'rev-parse', '--abbrev-ref', 'HEAD'), 'A1');
  assert.equal(git(made.path, 'status', '--porcelain'), '');
  assert.deepEqual(fs.readdirSync(staging()), []);
  assert.ok(listedPaths(repo).includes(fs.realpathSync.native(made.path)));
  assert.equal(path.basename(git(made.path, 'rev-parse', '--git-dir')), 'A1', "git's entry is named by the card");
});

test('a build cut off mid-checkout is cleared unjudged by the next one, which builds the worktree', (t) => {
  const repo = scratchRepo();
  onHome(t);
  cutOffBuild(repo, 'A1');
  const made = makeWorktree('A1', { repo });
  assert.equal(git(made.path, 'rev-parse', '--abbrev-ref', 'HEAD'), 'A1');
  assert.deepEqual(fs.readdirSync(staging()), []);
  assert.equal(listedPaths(repo).length, 2, 'the clone and the new worktree; the cut-off one is pruned');
});

test('a build cut off after its switch and before its move leaves a branch the next one deletes and makes again', (t) => {
  const repo = scratchRepo();
  onHome(t);
  cutOffBuild(repo, 'A1', { onBranch: true });
  const made = makeWorktree('A1', { repo });
  assert.equal(git(made.path, 'rev-parse', '--abbrev-ref', 'HEAD'), 'A1');
  assert.deepEqual(fs.readdirSync(staging()), []);
});

test('a staged branch holding commits past its base is kept, so the next build refuses the name', (t) => {
  const repo = scratchRepo();
  onHome(t);
  const dir = cutOffBuild(repo, 'A1', { onBranch: true });
  git(repo, 'update-ref', 'refs/heads/A1', git(repo, 'commit-tree', '-m', 'work', '-p', 'main', git(repo, 'rev-parse', 'main^{tree}')));
  assert.throws(() => makeWorktree('A1', { repo }), /branch A1 already exists .* holds 1 commit beyond main/);
  assert.equal(fs.existsSync(dir), false, 'the staging copy still goes');
});

test('a build still running elsewhere keeps its staging copy', (t) => {
  const repo = scratchRepo();
  onHome(t);
  const dir = cutOffBuild(repo, 'B1', { pid: process.pid });
  makeWorktree('A1', { repo });
  assert.ok(fs.existsSync(path.join(dir, 'B1')));
});

test('an add killed by a signal names it, leaves the real path empty and its staging copy gone', (t) => {
  const repo = scratchRepo();
  onHome(t);
  // A git that kills itself on worktree add, as a hub restart's SIGTERM to the board server's group does.
  const bin = path.join(home, 'bin');
  write(path.join(bin, 'git'), `#!/bin/sh\ncase " $* " in *" worktree add "*) kill -TERM $$;; esac\nexec ${spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim()} "$@"\n`);
  fs.chmodSync(path.join(bin, 'git'), 0o755);
  const saved = process.env.PATH;
  process.env.PATH = `${bin}:${saved}`;
  t.after(() => { process.env.PATH = saved; });
  assert.throws(() => makeWorktree('A1', { repo }), /git worktree add failed: git killed by SIGTERM/);
  process.env.PATH = saved;
  assert.equal(fs.existsSync(worktreePath(undefined, 'A1')), false);
  assert.deepEqual(fs.readdirSync(staging()), []);
  assert.equal(makeWorktree('A1', { repo }).branch, 'A1');
});

// The hub stops a board server by signalling its process group: the worktree's git leads its own (git.mjs gitApart).
test("a worktree's git runs in its own process group, outside its caller's", (t) => {
  const repo = scratchRepo();
  onHome(t);
  const bin = path.join(home, 'bin');
  const groups = path.join(home, 'groups');
  write(path.join(bin, 'git'), `#!/bin/sh\ncase " $* " in *" worktree add "*) ps -o pgid= -p $$ >> ${groups};; esac\nexec ${spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim()} "$@"\n`);
  fs.chmodSync(path.join(bin, 'git'), 0o755);
  const saved = process.env.PATH;
  process.env.PATH = `${bin}:${saved}`;
  t.after(() => { process.env.PATH = saved; });
  makeWorktree('A1', { repo });
  process.env.PATH = saved;
  const ours = spawnSync('ps', ['-o', 'pgid=', '-p', String(process.pid)], { encoding: 'utf8' }).stdout.trim();
  const theirs = fs.readFileSync(groups, 'utf8').trim();
  assert.ok(theirs && theirs !== ours, `git's group ${theirs}, ours ${ours}`);
});

test('a leftover branch with no commits and no worktree is remade', (t) => {
  const repo = scratchRepo();
  onHome(t);
  git(repo, 'branch', 'A1');
  const made = makeWorktree('A1', { repo });
  assert.equal(git(made.path, 'rev-parse', '--abbrev-ref', 'HEAD'), 'A1');
});

test('a branch whose worktree folder is gone is pruned, then remade', (t) => {
  const repo = scratchRepo();
  onHome(t);
  const first = makeWorktree('A1', { repo });
  fs.rmSync(first.path, { recursive: true });
  const made = makeWorktree('A1', { repo });
  assert.equal(git(made.path, 'rev-parse', '--abbrev-ref', 'HEAD'), 'A1');
});

test('a leftover branch holding commits is refused, naming them', (t) => {
  const repo = scratchRepo();
  onHome(t);
  git(repo, 'update-ref', 'refs/heads/A1', git(repo, 'commit-tree', '-m', 'work', '-p', 'main', git(repo, 'rev-parse', 'main^{tree}')));
  assert.throws(() => makeWorktree('A1', { repo }), /branch A1 already exists .* holds 1 commit beyond main/);
});

test('a branch checked out in another worktree is refused, naming its path', (t) => {
  const repo = scratchRepo();
  onHome(t);
  const elsewhere = path.join(home, 'elsewhere');
  git(repo, 'worktree', 'add', '--quiet', '-b', 'A1', elsewhere, 'main');
  assert.throws(() => makeWorktree('A1', { repo }), (e) => e.message.includes('checked out at') && e.message.includes('elsewhere'));
});
