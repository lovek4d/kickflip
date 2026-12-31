// [A fix run works in the red PR's repo](../docs/adr/2026-12-30-2203-a-fix-run-works-in-the-red-prs-repo.md)
// A fix run on a task's red PR in another repo than its board's, from its start to its push.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fakeGh, calls } from '../shared/fake-gh.mjs';
import { startFix } from './fix-run.mjs';
import { launchRun } from './headless.mjs';
import { startRebase } from './rebase-run.mjs';
import { builderRepo } from './worktree.mjs';
import { boardWith, home, at, site, read, write, git, commit, boardWorktree, launched, record, itemOf, remoteBoard, onHome, otherRepo } from './board-fixture.mjs';

// A task whose board PR, #100, is open.
async function onePR(t) {
  onHome(t);
  const ghDir = path.join(home, 'gh');
  const origin = remoteBoard(() => ({ github: 'owner/project' }));
  const env = { PATH: `${fakeGh(ghDir)}:${process.env.PATH}` };
  const b = (...args) => boardWith(['--site', 'orch', ...args], env);
  launched('orch', 'w/A1');
  assert.equal((await b('builder', 'start', 'w/A1', '--kind', 'build')).code, 0);
  commit(boardWorktree(), 'work.txt', 'built\n', 'feat: work\n\nRefs: A1');
  assert.equal((await b('builder', 'done', 'w/A1', '--summary', 'Built it.', '--text', 'Checked it.')).code, 0);
  return { ghDir, origin, b };
}

// That task with a second PR in the board's own repo, #5, on branch feat, which targets develop.
async function twoInOneRepo(t) {
  const { ghDir, origin, b } = await onePR(t);
  git(origin, 'checkout', '--quiet', '-b', 'develop');
  commit(origin, 'develop.txt', 'develop\n', 'develop');
  git(origin, 'checkout', '--quiet', '-b', 'feat');
  commit(origin, 'second.txt', 'second\n', 'feat: the second');
  git(origin, 'checkout', '--quiet', 'develop');
  commit(origin, 'moved.txt', 'moved\n', 'develop moved');
  git(origin, 'checkout', '--quiet', 'main');
  const wave = read(at('waves', 'w', 'wave.json'));
  wave.items[0].prs.push({ number: 5 });
  write(at('waves', 'w', 'wave.json'), wave);
  return { ghDir, origin, b, tip: (branch) => git(origin, 'rev-parse', branch) };
}

// That task with a second PR in another repo, o/site#5, on its branch feat, which targets develop.
async function twoPRs(t) {
  const { ghDir, origin, b } = await onePR(t);
  const { bare, clone } = otherRepo(t, origin);
  git(clone, 'checkout', '--quiet', '-b', 'develop');
  commit(clone, 'develop.txt', 'develop\n', 'develop');
  git(clone, 'push', '--quiet', 'origin', 'develop');
  git(clone, 'checkout', '--quiet', '-b', 'feat');
  commit(clone, 'site.txt', 'site\n', 'feat: the site');
  git(clone, 'push', '--quiet', 'origin', 'feat');
  git(clone, 'checkout', '--quiet', 'main');
  git(clone, 'branch', '-D', 'feat');
  const wave = read(at('waves', 'w', 'wave.json'));
  wave.items[0].prs.push({ repo: 'o/site', number: 5 });
  write(at('waves', 'w', 'wave.json'), wave);
  const head = git(bare, 'rev-parse', 'feat');
  const due = { pr: 5, repo: 'o/site', baseRefName: 'develop', branch: 'feat', failing: ['unit'], fix: `${head}:unit`, ran: { head, base: null } };
  return { ghDir, origin, bare, b, head, due };
}

const trees = () => itemOf().repo_worktrees.map(({ path: p, branch, base }) => [p, branch, base]);

test("a fix run on a task's red PR in another repo works in a worktree there and pushes to that PR alone, and the task keeps its own worktree", async (t) => {
  const { ghDir, origin, bare, b, head, due } = await twoPRs(t);
  const started = await startFix(site('orch'), 'w/A1', due);
  assert.equal(git(started.worktree, 'rev-parse', 'HEAD'), head, "on the PR's branch");
  assert.deepEqual([record().worktree.path, record().label, itemOf().worktree.path], [started.worktree, 'Fix CI', boardWorktree()]);
  assert.deepEqual(trees(), [[started.worktree, 'feat', 'develop']]);
  assert.deepEqual([itemOf().fix_run.pr, itemOf().fix_run.repo, itemOf().fix_run.base, itemOf().ci_ran], [5, 'o/site', 'develop', {}]);
  let told;
  await launchRun(site('orch'), started, { claim: { settle: () => {}, release: () => {} }, launch: async ({ cwd, prompt, log }) => {
    told = { cwd, prompt };
    fs.mkdirSync(path.dirname(log), { recursive: true });
    fs.writeFileSync(log, '');
    return { pid: process.pid, sessionId: 'fix', log };
  } });
  assert.equal(told.cwd, started.worktree);
  for (const want of ['PR o/site#5 is open and failing the check unit', 'origin/develop']) assert.ok(told.prompt.includes(want), `its brief has ${want}`);

  launched('orch', 'w/A1');
  assert.equal((await b('builder', 'start', 'w/A1', '--kind', 'build', '--label', 'Fix CI')).code, 0);
  assert.equal(record().worktree.path, started.worktree, "the run's own check-in keeps it");
  commit(started.worktree, 'fix.txt', 'fixed\n', 'fix: the unit test');
  const fixed = git(started.worktree, 'rev-parse', 'HEAD');
  const own = git(origin, 'rev-parse', 'me/orch/a1');
  const done = await b('builder', 'done', 'w/A1', '--summary', 'Fixed it.', '--calls', '0', '--text', 'Fixed the unit test.');
  assert.equal(done.code, 0, done.err);
  assert.ok(done.out.includes('\nA1: pushed feat to PR o/site#5\n'), done.out);
  assert.deepEqual([git(bare, 'rev-parse', 'feat'), git(origin, 'rev-parse', 'me/orch/a1')], [fixed, own]);
  assert.equal(calls(ghDir).filter((a) => a[0] === 'pr' && ['create', 'edit'].includes(a[1])).length, 1, "no PR opened or edited but the task's own");
  assert.deepEqual([itemOf().prs, itemOf().fix_run, record().worktree], [[{ number: 100 }, { repo: 'o/site', number: 5 }], undefined, undefined]);

  launched('orch', 'w/A1');
  const build = await b('builder', 'start', 'w/A1', '--kind', 'build');
  assert.equal(build.code, 0, build.err);
  assert.equal(record().worktree.path, boardWorktree());
});

// [A run on any other PR of a task works in a worktree of its own](../docs/adr/2026-12-30-2352-a-run-on-any-other-pr-of-a-task-works-in-a-worktree-of-its-own.md)
test("a fix run, then a rebase run, on a task's second PR in the same repo each push to its branch, and the first one's stays", async (t) => {
  const { ghDir, b, tip } = await twoInOneRepo(t);
  const [own, red] = [tip('me/orch/a1'), tip('feat')];
  const kept = git(boardWorktree(), 'rev-parse', 'HEAD');
  const started = await startFix(site('orch'), 'w/A1', { pr: 5, baseRefName: 'develop', branch: 'feat', failing: ['unit'], fix: `${red}:unit`, ran: { head: red, base: null } });
  assert.notEqual(started.worktree, boardWorktree());
  assert.deepEqual([git(started.worktree, 'rev-parse', 'HEAD'), git(started.worktree, 'rev-parse', '--abbrev-ref', 'HEAD')], [red, 'feat']);
  assert.deepEqual([itemOf().worktree.path, itemOf().fix_run.base], [boardWorktree(), 'develop']);

  launched('orch', 'w/A1');
  assert.equal((await b('builder', 'start', 'w/A1', '--kind', 'build', '--label', 'Fix CI')).code, 0);
  assert.equal(record().worktree.path, started.worktree);
  commit(started.worktree, 'fix.txt', 'fixed\n', 'fix: the unit test');
  const fixed = git(started.worktree, 'rev-parse', 'HEAD');
  const done = await b('builder', 'done', 'w/A1', '--summary', 'Fixed it.', '--calls', '0', '--text', 'Fixed the unit test.');
  assert.equal(done.code, 0, done.err);
  assert.ok(done.out.includes('\nA1: pushed feat to PR owner/project#5\n'), done.out);
  assert.deepEqual([tip('feat'), tip('me/orch/a1')], [fixed, own]);
  assert.deepEqual([itemOf().prs, itemOf().fix_run, record().worktree], [[{ number: 100 }, { number: 5 }], undefined, undefined]);

  const again = await startRebase(site('orch'), 'w/A1', { pr: 5, baseRefName: 'develop', branch: 'feat', base: 'main', conflict: `${fixed}@main` });
  assert.deepEqual([git(again.worktree, 'rev-parse', 'HEAD'), itemOf().rebase_run.base], [fixed, 'develop'], 'onto the branch the PR targets');
  launched('orch', 'w/A1');
  assert.equal((await b('builder', 'start', 'w/A1', '--kind', 'build', '--label', 'Rebase')).code, 0);
  git(again.worktree, 'fetch', '--quiet', 'origin');
  git(again.worktree, 'rebase', '--quiet', 'origin/develop');
  const rebased = git(again.worktree, 'rev-parse', 'HEAD');
  const pushed = await b('builder', 'done', 'w/A1', '--text', 'Rebased onto develop.');
  assert.equal(pushed.code, 0, pushed.err);
  assert.deepEqual([tip('feat'), tip('me/orch/a1'), git(boardWorktree(), 'rev-parse', 'HEAD')], [rebased, own, kept]);
  assert.deepEqual(itemOf().rebased.map(({ from, to, base, replayed }) => [from, to, base, replayed]), [[fixed, rebased, 'develop', true]]);
  assert.equal(calls(ghDir).filter((a) => a[0] === 'pr' && ['create', 'edit'].includes(a[1])).length, 1, "no PR opened or edited but the task's own");

  // What builds next, a run on the first PR too, has the task's own worktree, measured from the board's base.
  const first = await startFix(site('orch'), 'w/A1', { pr: 100, branch: 'me/orch/a1', failing: ['unit'], fix: `${own}:unit`, ran: { head: own, base: null } });
  assert.deepEqual([first.worktree, itemOf().fix_run.repo], [boardWorktree(), undefined]);
  const of = (dir) => builderRepo(site('orch'), { repo: path.join(home, 'clone'), id: 'A1', dir }).base;
  assert.deepEqual([of(boardWorktree()), of(again.worktree)], ['main', 'develop']);
});

test("a run on a task's own PR takes the task's own worktree, though a run that never pushed left another repo's on the record", async (t) => {
  const { b, due } = await twoPRs(t);
  const there = await startFix(site('orch'), 'w/A1', due);
  write(at('waves', 'w', 'agents', 'A1.json'), { ...record(), done: new Date().toISOString() });
  const started = await startFix(site('orch'), 'w/A1', { pr: 100, branch: 'me/orch/a1', failing: ['unit'], fix: 'abc:unit', ran: { head: 'abc', base: null } });
  assert.notEqual(started.worktree, there.worktree);
  assert.deepEqual([started.worktree, record().worktree.path, itemOf().worktree.path, itemOf().fix_run.repo], [boardWorktree(), boardWorktree(), boardWorktree(), undefined]);

  // So does any other build.
  write(at('waves', 'w', 'agents', 'A1.json'), { ...record(), done: new Date().toISOString() });
  await startFix(site('orch'), 'w/A1', due);
  write(at('waves', 'w', 'agents', 'A1.json'), { ...record(), done: new Date().toISOString() });
  launched('orch', 'w/A1');
  const build = await b('builder', 'start', 'w/A1', '--kind', 'build');
  assert.equal(build.code, 0, build.err);
  assert.deepEqual([record().worktree.path, itemOf().fix_run], [boardWorktree(), undefined]);
});
