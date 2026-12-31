// Boards on a folder the owner picked, each in its own base worktree of that folder's repo: moving over, landing,
// what a land and a pull do to the folder, and closing.
import { boardOn, branches, buildTask, commit, copyOfOrigin, finishTask, git, home, makeBase, newBase, originRepo, read, readManifest, siteOf, web, write } from './base-boards-fixture.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const { boardMover } = await import('./move-boards.mjs');
const { followFolder, moveFolder } = await import('./base-worktree.mjs');
const { closeBoard, deleteClosedBoard, reopenBoard } = await import('./close-board.mjs');
const { boardWorktree } = await import('../board/worktree.mjs');

let made = 0;
// A repo of the owner's own at ~/dev/own<n> with no remote, its test script passing.
function ownFolder() {
  const dir = path.join(home, 'dev', `own${++made}`);
  fs.mkdirSync(dir, { recursive: true });
  git(dir, 'init', '--quiet', '-b', 'main');
  write(path.join(dir, '.kickflip', 'test'), '#!/bin/sh\necho ok\n');
  fs.chmodSync(path.join(dir, '.kickflip', 'test'), 0o755);
  write(path.join(dir, 'notes.txt'), 'notes\n');
  commit(dir, 'first');
  return dir;
}
const onFolder = (route, folder, more = {}) => boardOn(route, { github: undefined }, folder, { local: true, ...more });
async function pass() {
  const lines = [];
  const moved = await boardMover({ log: (...parts) => lines.push(parts.join(' ')) })();
  return { moved, lines };
}
const head = (dir, ref = 'HEAD') => git(dir, 'rev-parse', ref);
const on = (dir) => git(dir, 'symbolic-ref', '--short', 'HEAD');
const thread = (route) => fs.readFileSync(path.join(siteOf(route).dir, 'data', 'threads', `${read(path.join(siteOf(route).dir, 'board.json')).slug}__T1.jsonl`), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const behindLines = (route) => thread(route).filter((l) => l.line === 'folder-behind');
async function lands(route, tree) {
  const landed = await finishTask(route, tree);
  assert.equal(landed.code, 0, landed.out);
  return landed;
}
// What a land does to the owner's folder, once the board's base worktree holds the work: work commits there, and the
// folder follows. → moveFolder's answer
const movesFolder = (route, work) => { const { base, branch } = siteOf(route); work(base.path); return moveFolder(base, branch, head(base.path)); };
const follow = (route) => { const { base, branch } = siteOf(route); return followFolder(base, branch); };

test('a folder board moves to its own worktree once idle, leaving the folder as it was, and its open task lands there and into the folder with no remote', async () => {
  const folder = ownFolder();
  onFolder('moves', folder);
  const tree = await buildTask('moves');
  write(path.join(folder, 'draft.txt'), 'not committed');
  const at = head(folder);
  assert.deepEqual(await pass(), { moved: [], lines: [] }, 'its task is building');

  write(path.join(siteOf('moves').dir, 'data', 'agents', 'T1.json'), { label: 'Builder', kind: 'build', started: '2026-12-18T10:00:00.000Z', done: '2026-12-18T11:00:00.000Z', worktree: tree });
  assert.deepEqual(await pass(), { moved: ['moves'], lines: ['/moves works in its own worktree now'] });
  const { base } = siteOf('moves');
  assert.deepEqual(base, { path: web('bases', 'moves'), branch: 'kickflip/base/moves', copy: folder, folder: true });
  assert.deepEqual([head(base.path), on(base.path), head(folder), on(folder), git(folder, 'status', '--porcelain')], [at, base.branch, at, 'main', '?? draft.txt']);
  assert.deepEqual(await pass(), { moved: [], lines: [] }, 'a moved board is left alone');

  await lands('moves', tree);
  assert.equal(fs.readFileSync(path.join(folder, 'moves.txt'), 'utf8'), 'moves.txt\n', 'the folder’s files move with the land');
  assert.deepEqual([head(folder), on(folder), head(folder, 'main~1')], [head(base.path), 'main', at]);
  assert.equal(git(folder, 'status', '--porcelain'), '?? draft.txt');
  assert.deepEqual(behindLines('moves'), []);
});

test('a move cut short finishes on the next pass, and a board in a folder inside a repo or in no repo stays as it is', async () => {
  const folder = ownFolder();
  onFolder('cut-short', folder);
  const left = await makeBase(newBase('cut-short', folder, { folder: true }), { ref: 'refs/heads/main' });
  write(path.join(left.path, 'half'), 'written');
  fs.mkdirSync(path.join(folder, 'inner'));
  onFolder('inner', path.join(folder, 'inner'));
  fs.mkdirSync(path.join(home, 'plain'), { recursive: true });
  onFolder('plain', path.join(home, 'plain'));
  assert.deepEqual(await pass(), { moved: ['cut-short'], lines: ['/cut-short works in its own worktree now'] });
  assert.equal(git(left.path, 'status', '--porcelain'), '');
  assert.deepEqual([siteOf('inner').base, siteOf('plain').base], [undefined, undefined]);
});

test('with the folder on another branch a land leaves its files alone and moves only the base branch', async () => {
  const folder = ownFolder();
  onFolder('elsewhere', folder);
  await pass();
  git(folder, 'switch', '--quiet', '-c', 'feature');
  const at = commit(folder, 'mine');
  assert.equal(await movesFolder('elsewhere', (dir) => commit(dir, 'elsewhere.txt')), null);
  assert.deepEqual([on(folder), head(folder), git(folder, 'status', '--porcelain')], ['feature', at, '']);
  assert.equal(fs.existsSync(path.join(folder, 'elsewhere.txt')), false);
  assert.equal(git(folder, 'show', 'main:elsewhere.txt'), 'elsewhere.txt');
});

test('a land that touches an uncommitted edit lands and leaves the folder as it is, saying so; other boards on the folder build on it, and the folder catches up once the edit is out of the way', async () => {
  const folder = ownFolder();
  onFolder('edited', folder);
  onFolder('beside', folder);
  await pass();
  const at = head(folder);
  const tree = await buildTask('edited');
  commit(tree.path, 'notes.txt', 'feat: the notes');
  write(path.join(folder, 'notes.txt'), 'the owner’s edit');
  await lands('edited', tree);
  const { base } = siteOf('edited');
  assert.deepEqual([head(folder), on(folder), git(folder, 'status', '--porcelain'), fs.readFileSync(path.join(folder, 'notes.txt'), 'utf8')], [at, 'main', 'M notes.txt', 'the owner’s edit']);
  assert.equal(head(base.path, 'HEAD~1'), at, 'the work landed');
  const [line] = behindLines('edited');
  assert.equal(line.text, 'Merged, but your folder is behind main: your edits are in the way in notes.txt');
  assert.equal(line.detail, `${folder} is behind main.\nYour uncommitted edits are in the way in notes.txt. Stash them and the folder catches up on the next pull.`);

  const second = await buildTask('beside');
  assert.equal(git(second.path, 'show', 'HEAD:edited.txt'), 'edited.txt', 'a new build starts on what landed');
  await lands('beside', second);
  assert.equal(head(siteOf('beside').base.path, 'HEAD~1'), head(base.path), 'on top of the first board’s land');
  assert.equal(head(folder), at);

  git(folder, 'checkout', '--quiet', '--', 'notes.txt');
  const followed = await follow('edited');
  assert.deepEqual([followed.commits, followed.behind], [1, null]);
  assert.deepEqual([head(folder), git(folder, 'status', '--porcelain')], [head(siteOf('beside').base.path), '']);
  assert.equal(fs.readFileSync(path.join(folder, 'beside.txt'), 'utf8'), 'beside.txt\n');
  assert.equal(git(folder, 'for-each-ref', 'refs/kickflip/landed'), '', 'nothing waits for the folder any more');
});

test('a land that adds a file git ignores in the folder leaves the owner’s copy of it alone', async () => {
  const folder = ownFolder();
  write(path.join(folder, '.gitignore'), '.env\n');
  commit(folder, 'ignores');
  onFolder('ignored', folder);
  await pass();
  write(path.join(folder, '.env'), 'the owner’s keys');
  const behind = await movesFolder('ignored', (dir) => {
    write(path.join(dir, '.env'), 'sample keys');
    git(dir, 'add', '--force', '.env');
    commit(dir, 'sample.txt');
  });
  assert.equal(fs.readFileSync(path.join(folder, '.env'), 'utf8'), 'the owner’s keys');
  assert.deepEqual([behind.split, behind.files], [false, ['.env']]);
});

test('commits of the owner’s own while the folder is behind keep it as it is, naming what brings them together', async () => {
  const folder = ownFolder();
  onFolder('split', folder);
  await pass();
  write(path.join(folder, 'notes.txt'), 'the owner’s edit');
  assert.deepEqual((await movesFolder('split', (dir) => commit(dir, 'notes.txt'))).files, ['notes.txt']);
  git(folder, 'commit', '--quiet', '-am', 'my notes');
  const mine = head(folder);
  const { base } = siteOf('split');
  const landed = head(base.path);
  const { behind } = await follow('split');
  assert.deepEqual([behind.split, head(folder), head(base.path)], [true, mine, landed]);
  git(folder, 'merge', '--quiet', '-X', 'ours', '--no-edit', base.branch);
  assert.equal((await follow('split')).behind, null);
  assert.equal(head(base.path), head(folder));
});

test('the board follows the folder’s own branch: a commit, an amended one, and a commit made by hand in the worktree, which reaches the folder', async () => {
  const folder = ownFolder();
  onFolder('follows', folder);
  await pass();
  const { base } = siteOf('follows');
  const first = commit(folder, 'mine');
  assert.deepEqual(await follow('follows'), { from: head(folder, 'HEAD~1'), to: first, commits: 1, behind: null });
  git(folder, 'commit', '--quiet', '--amend', '-m', 'feat: reworded');
  await follow('follows');
  assert.equal(head(base.path), head(folder), 'no work of the board’s is on the amended commit');

  const byHand = commit(base.path, 'by-hand');
  assert.equal((await follow('follows')).commits, 0);
  assert.equal(head(folder), byHand);

  commit(base.path, 'here');
  const there = commit(folder, 'there');
  await assert.rejects(follow('follows'), /holds 1 commit of its own/);
  assert.equal(head(folder), there);
  assert.equal(git(base.path, 'show', 'HEAD:here'), 'here', 'nothing is dropped');
});

test('a build starts on a commit the owner just made in the folder', async () => {
  const folder = ownFolder();
  onFolder('fresh', folder);
  await pass();
  const mine = commit(folder, 'just-now');
  const tree = await boardWorktree(siteOf('fresh').dir, 'T1');
  assert.equal(head(tree.path), mine);
});

test('a folder with a GitHub origin pushes its land when the board’s switch is on', async () => {
  const origin = originRepo();
  const folder = copyOfOrigin(origin, path.join(home, 'dev', origin.name));
  boardOn('pushes', origin, folder, { local: true });
  await pass();
  await lands('pushes', await buildTask('pushes'));
  assert.equal(git(origin.bare, 'show', 'main:pushes.txt'), 'pushes.txt');
  assert.equal(head(folder), head(origin.bare, 'main'));
});

test('closing and deleting a board on a folder takes its worktrees and branches, never the folder or another board’s, and a reopen makes its worktree again', async () => {
  const folder = ownFolder();
  onFolder('goes', folder);
  onFolder('stays-on', folder);
  await pass();
  await lands('goes', await buildTask('goes'));
  const live = () => new Map();
  const { base } = siteOf('goes');
  assert.deepEqual((await closeBoard('goes', 'goes', { live })).kept, []);
  assert.deepEqual([fs.existsSync(base.path), branches(folder)], [false, ['kickflip/base/stays-on', 'main']]);
  await reopenBoard('goes');
  assert.equal(head(base.path), head(folder));

  commit(base.path, 'never-landed');
  assert.deepEqual((await closeBoard('goes', 'goes', { live })).kept, [{ at: base.branch, why: '1 commit not on main' }]);
  await assert.rejects(deleteClosedBoard('goes'), { status: 409, message: /kickflip\/base\/goes has 1 commit not on main/ });
  git(base.path, 'reset', '--quiet', '--hard', 'main');
  assert.equal((await deleteClosedBoard('goes')).cloneRemoved, false);
  assert.deepEqual([fs.existsSync(folder), branches(folder), readManifest().closed], [true, ['kickflip/base/stays-on', 'main'], undefined]);
  assert.equal(git(folder, 'for-each-ref', 'refs/kickflip/followed/kickflip/base/goes'), '');
});
