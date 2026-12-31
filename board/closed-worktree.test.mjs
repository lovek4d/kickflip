// docs/adr/2026-11-22-2345-a-closed-tasks-worktree-goes-and-the-hub-sweeps-what-is-left.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { endRuns, removeCardWorktrees } from './card-trees.mjs';
import { dropCard } from './drop-card.mjs';
import { trackRun } from './run-figures.mjs';
import { holdingTurn, lineCleared } from './turn-line.mjs';
import { removeClosedWorktree } from './worktree.mjs';
import { ago, at, git, commit, itemOf, onHome, read, scratchRepo, site, boardWorktree as worktree, branches, onOrch, launched, threadOf, write, closeTask } from './board-fixture.mjs';

const BRANCH = 'me/orch/a1';
const close = () => closeTask('orch', 'w/A1', { text: 'Closed without landing.' });
const kept = () => threadOf().filter((m) => m.line === 'worktree-kept').map((m) => m.text);

test('a task closing without a land removes the worktree its build kept, and its branch, when it holds no work', async () => {
  const repo = scratchRepo();
  assert.equal((await onOrch('builder', 'start', 'w/A1', '--worktree', '--repo', repo)).code, 0);
  assert.ok(fs.existsSync(worktree()));
  const r = await close();
  assert.equal(r.code, 0, r.err);
  assert.equal(fs.existsSync(worktree()), false);
  assert.equal(branches(repo).includes(BRANCH), false);
  assert.deepEqual(kept(), []);
});

test("a closing task's worktree holding commits that never landed, or uncommitted changes, stays with a thread line saying why", async () => {
  const repo = scratchRepo();
  assert.equal((await onOrch('builder', 'start', 'w/A1', '--worktree', '--repo', repo)).code, 0);
  commit(worktree(), 'work.txt', 'built\n');
  write(path.join(worktree(), 'loose.txt'), 'not committed\n');
  assert.equal((await close()).code, 0);
  assert.ok(fs.existsSync(path.join(worktree(), 'work.txt')));
  assert.ok(branches(repo).includes(BRANCH));
  assert.deepEqual(kept(), ['Kept its worktree, removed in 14 days: 1 commit never landed and 1 changed file, on branch me/orch/a1']);
});

test("a closing task's worktree stays while its launched build still runs, with a thread line saying so", async () => {
  const repo = scratchRepo();
  launched('orch', 'w/A1');
  assert.equal((await onOrch('builder', 'start', 'w/A1', '--worktree', '--repo', repo)).code, 0);
  assert.equal((await close()).code, 0);
  assert.ok(fs.existsSync(worktree()));
  assert.deepEqual(kept(), ['Kept its worktree, removed in 14 days: its build was still running, on branch me/orch/a1']);
});

// [A run's temp folder and a task's worktree go where they end](../docs/adr/2026-12-31-0240-a-runs-temp-folder-and-a-tasks-worktree-go-where-they-end.md)
const NO_PID = 2 ** 22 + 1;
// Tracks a run of agent on A1 whose process is gone, its launch claim with it.
async function runOver(agent = 'main') {
  const file = at('waves', 'w', 'agents', agent === 'main' ? 'A1.json' : `A1@${agent}.json`);
  const started = ago(60_000);
  if (!fs.existsSync(file)) write(file, { label: 'Reader', kind: 'reader', started });
  await trackRun(site('orch'), file, { ...read(file), session: { pid: NO_PID, log: `${agent}-A1-2026-12-18T10-00-00-000Z.log`, at: started } });
  fs.rmSync(site('orch', 'data', 'launches', encodeURIComponent(`w/A1~${agent}`)), { force: true });
}

test("a closed task's worktree goes as its last run ends, and an open task's stays", async (t) => {
  onHome(t);
  const repo = scratchRepo();
  launched('orch', 'w/A1');
  launched('orch', 'w/A1', 'reader-1');
  assert.equal((await onOrch('builder', 'start', 'w/A1', '--worktree', '--repo', repo)).code, 0);
  await runOver('reader-1');
  await endRuns(site('orch'));
  assert.ok(fs.existsSync(worktree()), 'the task is open');

  launched('orch', 'w/A1', 'reader-1');
  assert.equal((await close()).code, 0);
  await runOver('reader-1');
  await endRuns(site('orch'));
  assert.ok(fs.existsSync(worktree()), 'its build still runs');
  await runOver();
  await endRuns(site('orch'));
  assert.equal(fs.existsSync(worktree()), false);
  assert.equal(branches(repo).includes(BRANCH), false);
  assert.equal(kept().length, 1, 'the close alone wrote a line');
});

test("a closed task's worktree with work that never landed stays as its last run ends", async (t) => {
  onHome(t);
  launched('orch', 'w/A1');
  assert.equal((await onOrch('builder', 'start', 'w/A1', '--worktree', '--repo', scratchRepo())).code, 0);
  commit(worktree(), 'work.txt', 'built\n');
  assert.equal((await close()).code, 0);
  await runOver();
  await endRuns(site('orch'));
  assert.ok(fs.existsSync(path.join(worktree(), 'work.txt')));
});

const drop = () => dropCard(site('orch'), { source: { file: at('waves', 'w', 'wave.json'), dir: at('waves', 'w') }, item: itemOf(), key: 'w/A1' });

test("a dropped task's clean worktree goes with it, and one with work stays", async (t) => {
  onHome(t);
  const repo = scratchRepo();
  assert.equal((await onOrch('builder', 'start', 'w/A1', '--worktree', '--repo', repo)).code, 0);
  const before = read(at('waves', 'w', 'wave.json'));
  await drop();
  assert.equal(itemOf(), undefined);
  assert.equal(fs.existsSync(worktree()), false);
  assert.equal(branches(repo).includes(BRANCH), false);

  write(at('waves', 'w', 'wave.json'), before);
  git(repo, 'worktree', 'add', '--quiet', '-b', BRANCH, worktree(), 'main');
  write(path.join(worktree(), 'loose.txt'), 'not committed\n');
  await drop();
  assert.equal(itemOf(), undefined);
  assert.ok(fs.existsSync(path.join(worktree(), 'loose.txt')));
});

test("a dropped task's worktree a run still works in goes as that run ends", async (t) => {
  onHome(t);
  launched('orch', 'w/A1');
  assert.equal((await onOrch('builder', 'start', 'w/A1', '--worktree', '--repo', scratchRepo())).code, 0);
  await drop();
  assert.ok(fs.existsSync(worktree()));
  await runOver();
  await endRuns(site('orch'));
  assert.equal(fs.existsSync(worktree()), false);
});

// A1's worktree with one commit on it, → {repo, tree, head: that commit}
async function builtTree() {
  const repo = scratchRepo();
  assert.equal((await onOrch('builder', 'start', 'w/A1', '--worktree', '--repo', repo)).code, 0);
  commit(worktree(), 'work.txt', 'built\n');
  return { repo, tree: { path: worktree(), branch: BRANCH, repo }, head: git(worktree(), 'rev-parse', 'HEAD') };
}
const setA1 = (fields) => {
  const file = at('waves', 'w', 'wave.json');
  const wave = read(file);
  write(file, { ...wave, items: wave.items.map((it) => (it.id === 'A1' ? { ...it, ...fields } : it)) });
};
const merge = (head) => closeTask('orch', 'w/A1', { by: 'merge', merged: [{ repo: 'o/r', number: 7, ...(head ? { head } : {}) }] });

test("a merge removes the worktree whose every commit its PR's merged head holds, squashed or not", async () => {
  const { repo, head } = await builtTree();
  setA1({ prs: [{ repo: 'o/r', number: 7 }] });
  const r = await merge(head);
  assert.equal(r.code, 0, r.err);
  assert.equal(itemOf().prs[0].head, head);
  assert.equal(fs.existsSync(worktree()), false);
  assert.equal(branches(repo).includes(BRANCH), false);
  assert.deepEqual(kept(), []);
});

test('a merge keeps the worktree and branch with a commit past the merged head, naming the branch', async () => {
  const { repo, head } = await builtTree();
  setA1({ prs: [{ repo: 'o/r', number: 7 }] });
  commit(worktree(), 'more.txt', 'second round\n');
  const r = await merge(head);
  assert.equal(r.code, 0, r.err);
  assert.equal(itemOf().lane, 'done');
  assert.ok(fs.existsSync(path.join(worktree(), 'more.txt')));
  assert.ok(branches(repo).includes(BRANCH));
  assert.deepEqual(kept(), [`Kept its worktree, removed in 14 days: 1 commit never landed, on branch ${BRANCH}`]);
});

test("a reopened task's work after its merge survives the owner's Done", async () => {
  const { repo, head } = await builtTree();
  commit(worktree(), 'more.txt', 'later\n');
  setA1({ lane: 'review', reopened_at: new Date().toISOString(), prs: [{ repo: 'o/r', number: 7, merged_at: '2026-11-22T10:00:00.000Z', head }] });
  assert.equal((await close()).code, 0);
  assert.ok(branches(repo).includes(BRANCH));
  assert.ok(fs.existsSync(worktree()));
  assert.deepEqual(kept(), [`Kept its worktree, removed in 14 days: 1 commit never landed, on branch ${BRANCH}`]);
});

test('a PR merged before the board stored its head counts for nothing, so what the base lacks is kept', async () => {
  const { repo } = await builtTree();
  setA1({ lane: 'review', reopened_at: new Date().toISOString(), prs: [{ repo: 'o/r', number: 7, merged_at: '2026-11-22T10:00:00.000Z' }] });
  assert.equal((await close()).code, 0);
  assert.ok(branches(repo).includes(BRANCH));
  assert.ok(fs.existsSync(worktree()));
  assert.deepEqual(kept(), [`Kept its worktree, removed in 14 days: 1 commit never landed, on branch ${BRANCH}`]);
});

test('a worktree one PR has for itself is kept or removed by the same rule', async () => {
  const { repo, head } = await builtTree();
  const dir = at('kickflip', 'worktrees', 'orch', 'A1-pr-8');
  git(repo, 'branch', 'release', 'main');
  git(repo, 'worktree', 'add', '--quiet', '-b', 'second', dir, 'main');
  commit(dir, 'second.txt', 'second\n');
  setA1({ prs: [{ repo: 'o/r', number: 7 }], repo_worktrees: [{ path: dir, branch: 'second', repo, base: 'release' }] });
  assert.equal((await merge(head)).code, 0);
  assert.deepEqual([fs.existsSync(worktree()), fs.existsSync(dir)], [false, true]);
  assert.deepEqual(kept(), ['Kept its worktree, removed in 14 days: 1 commit never landed, on branch second']);
});

test('removeClosedWorktree fetches a merged head the repo lacks, and keeps the worktree when it cannot', async () => {
  const { repo, tree, head } = await builtTree();
  // GitHub's Update branch: the merged head is a commit over the branch's own that was never fetched here.
  const origin = at('origin.git');
  git(repo, 'clone', '--quiet', '--bare', repo, origin);
  const other = at('other');
  git(repo, 'clone', '--quiet', '--branch', BRANCH, origin, other);
  commit(other, 'updated.txt', 'updated\n');
  const merged = git(other, 'rev-parse', 'HEAD');
  assert.notEqual(merged, head);
  const landed = [{ number: 7, head: merged }];
  assert.equal(await removeClosedWorktree(tree, { base: 'main', landed }), '1 commit never landed');
  git(other, 'push', '--quiet', 'origin', 'HEAD:refs/pull/7/head');
  git(repo, 'remote', 'add', 'origin', origin);
  assert.equal(await removeClosedWorktree(tree, { base: 'main', landed }), null);
  assert.equal(fs.existsSync(worktree()), false);
});

test('removeClosedWorktree keeps commits on a detached HEAD, and a worktree git cannot read', async () => {
  const { repo, tree, head } = await builtTree();
  const landed = [{ number: 7, head }];
  git(worktree(), 'checkout', '--quiet', '--detach');
  commit(worktree(), 'loose.txt', 'detached\n');
  assert.equal(await removeClosedWorktree(tree, { base: 'main', landed }), '1 commit never landed');
  const index = path.join(git(worktree(), 'rev-parse', '--absolute-git-dir'), 'index');
  git(worktree(), 'checkout', '--quiet', BRANCH);
  fs.writeFileSync(index, 'broken');
  assert.match(await removeClosedWorktree(tree, { base: 'main', landed }), /^git status failed/);
  assert.ok(fs.existsSync(worktree()));
  assert.ok(branches(repo).includes(BRANCH));
});

test("removeClosedWorktree with force 'all' takes a worktree and its branch whatever they hold", async () => {
  const { repo, tree, head } = await builtTree();
  write(path.join(worktree(), 'loose.txt'), 'not committed\n');
  assert.equal(await removeClosedWorktree(tree, { base: 'main', landed: [{ head }] }), '1 changed file');
  assert.equal(await removeClosedWorktree(tree, { base: 'main', force: 'all' }), null);
  assert.equal(fs.existsSync(worktree()), false);
  assert.equal(branches(repo).includes(BRANCH), false);
  assert.equal(await removeClosedWorktree(tree, { base: 'main' }), null, 'a worktree already gone is nothing to keep');
});

// [After 14 days a closed task's folder goes and its branch stays](../docs/adr/2026-12-31-1020-a-closing-task-stops-its-tests-and-a-leftover-folder-never-blocks-a-resume.md)
test("removeClosedWorktree with force 'folder' leaves the branch only when it holds commits that never landed", async () => {
  const { repo, tree, head } = await builtTree();
  write(path.join(worktree(), 'loose.txt'), 'not committed\n');
  assert.equal(await removeClosedWorktree(tree, { base: 'main', force: 'folder' }), null);
  assert.equal(fs.existsSync(worktree()), false);
  assert.equal(git(repo, 'rev-parse', BRANCH), head);

  git(repo, 'worktree', 'add', '--quiet', worktree(), BRANCH);
  assert.equal(await removeClosedWorktree(tree, { base: 'main', landed: [{ head }], force: 'folder' }), null);
  assert.equal(branches(repo).includes(BRANCH), false, 'a merged PR holds its commits');
});

test("removeClosedWorktree with force 'folder' keeps the commits only a detached HEAD has on a branch of their own", async () => {
  const { repo, tree, head } = await builtTree();
  git(worktree(), 'checkout', '--quiet', '--detach');
  commit(worktree(), 'loose.txt', 'detached\n');
  const loose = git(worktree(), 'rev-parse', 'HEAD');
  assert.equal(await removeClosedWorktree(tree, { base: 'main', landed: [{ head }], force: 'folder' }), null);
  assert.equal(branches(repo).includes(BRANCH), false);
  assert.equal(git(repo, 'rev-parse', `${BRANCH}-detached`), loose);
});

// [A closing task stops its tests](../docs/adr/2026-12-31-1020-a-closing-task-stops-its-tests-and-a-leftover-folder-never-blocks-a-resume.md)
test("a close waits for its task's tests to leave the host's line, and keeps the worktree while they stay", async (t) => {
  await builtTree();
  onHome(t);
  git(worktree(), 'reset', '--quiet', '--hard', 'main');
  const over = /** @type {PromiseWithResolvers<void>} */ (Promise.withResolvers());
  const began = /** @type {PromiseWithResolvers<void>} */ (Promise.withResolvers());
  const tests = holdingTurn('A1', () => { began.resolve(); return over.promise; }, { site: site('orch'), key: 'w/A1', check: true, kind: 'test' });
  await began.promise;
  const remove = (ms) => removeCardWorktrees(site('orch'), 'w/A1', at('waves', 'w'), itemOf(), undefined, ms);
  assert.deepEqual(await remove(50), [{ why: 'its tests were still running', branch: BRANCH }]);
  assert.ok(fs.existsSync(worktree()));
  assert.equal(await lineCleared(site('orch'), 'w/ENG-1', 50), null, "another task's tests hold nothing back");
  const removing = remove(60_000);
  over.resolve();
  assert.deepEqual(await removing, []);
  await tests;
  assert.equal(fs.existsSync(worktree()), false);
});
