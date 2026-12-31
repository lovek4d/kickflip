// [A folder with no .git never blocks a worktree](../docs/adr/2026-12-31-1020-a-closing-task-stops-its-tests-and-a-leftover-folder-never-blocks-a-resume.md)
// builder start with a folder in the place of its worktree; builder resume's are in resume-any.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { at, boardWorktree as worktree, git, launched, onHome, onOrch, record, scratchRepo, threadOf, write } from './board-fixture.mjs';
import { isThere, prWorktree } from './worktree.mjs';

// What a test run cut off by a removal writes again: a folder with nothing of the checkout in it.
const RESULTS = path.join('node_modules', '.vite', 'results.json');
const leftover = () => write(path.join(worktree(), RESULTS), '{}');
const aside = () => fs.readdirSync(path.dirname(worktree())).filter((name) => name.startsWith('A1.leftover-')).map((name) => path.join(path.dirname(worktree()), name));

test('builder start moves aside a folder with no .git in the place of its worktree, saying where', async () => {
  const repo = scratchRepo();
  leftover();
  const old = new Date(Date.now() - 5 * 86400_000);
  fs.utimesSync(worktree(), old, old);
  launched('orch', 'w/A1');
  const began = new Date();
  const r = await onOrch('builder', 'start', 'w/A1', '--worktree', '--repo', repo);
  assert.equal(r.code, 0, r.err);
  assert.equal(git(worktree(), 'rev-parse', '--abbrev-ref', 'HEAD'), 'me/orch/a1');
  assert.equal(fs.existsSync(path.join(worktree(), RESULTS)), false);
  const [to, ...more] = aside();
  assert.deepEqual(more, []);
  assert.ok(fs.existsSync(path.join(to, RESULTS)));
  assert.ok(fs.statSync(to).mtime >= began, 'dated as it moved, so the sweep leaves it a day');
  assert.ok(r.out.includes(`Moved aside the folder left in its place, which had no .git, to ${to}.\n`), r.out);
  assert.match(threadOf().find((m) => m.line === 'leftover-moved').text, /^Moved aside the folder left in its worktree's place, deleted after a day: .*A1\.leftover-\d+$/);
  assert.deepEqual(Object.keys(record().worktree).sort(), ['branch', 'path', 'repo']);
});

test('builder start leaves a folder with a .git of its own alone, and names it', async () => {
  const repo = scratchRepo();
  git(repo, 'clone', '--quiet', repo, worktree());
  const r = await onOrch('builder', 'start', 'w/A1', '--worktree', '--repo', repo);
  assert.deepEqual([r.code, r.err], [1, `--worktree: ${worktree()} already exists; land or remove it first\n`]);
  assert.ok(fs.existsSync(path.join(worktree(), '.git')));
  assert.deepEqual(aside(), []);
});

test("a run on a PR's branch moves such a folder aside too", async (t) => {
  const repo = scratchRepo();
  onHome(t);
  git(repo, 'remote', 'add', 'origin', repo);
  git(repo, 'branch', 'by-hand', 'main');
  leftover();
  const made = await prWorktree(at('kickflip', 'sites', 'orch'), 'A1', 'by-hand', { repo });
  assert.deepEqual([made.path, [made.aside]], [worktree(), aside()]);
});

test("isThere is false with no .git, and refuses a checkout that is no worktree of the task's repo", async () => {
  const repo = scratchRepo();
  const tree = { path: worktree(), repo };
  assert.equal(await isThere(tree), false);
  leftover();
  assert.equal(await isThere(tree), false);
  fs.rmSync(worktree(), { recursive: true });
  git(repo, 'worktree', 'add', '--quiet', '-b', 'A1', worktree(), 'main');
  assert.equal(await isThere(tree), true);
  // Its repo moved, so git can't read it.
  await assert.rejects(isThere({ path: worktree(), repo: at('gone') }), /A1 has a \.git but is no worktree of .*gone; move it away first/);
});
