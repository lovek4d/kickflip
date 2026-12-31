// builder resume on an In Review task with an open PR takes it back to In Progress, its builder resuming in its own
// session and worktree, and its builder done pushing to the same PR
// (docs/adr/2026-12-10-1028-builder-resume-takes-an-in-review-task-back-to-building-on-its-open-pr.md).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fakeGh, calls } from '../shared/fake-gh.mjs';
import { rerunBrief } from './headless.mjs';
import * as store from './store.mjs';
import { buildBoard, launchesDue } from './domain.mjs';
import { outsideData, readSnapshot } from './snapshot.mjs';
import { boardWith, home, at, site, write, read, commit, git, boardWorktree as worktree, launched, record, itemOf, threadOf, remoteBoard, onHome, newsOf } from './board-fixture.mjs';

const recordFile = () => at('waves', 'w', 'agents', 'A1.json');
const setA1 = (fields) => { const file = at('waves', 'w', 'wave.json'); const w = read(file); Object.assign(w.items.find((i) => i.id === 'A1'), fields); write(file, w); };
const onGitHub = () => {
  const ghDir = path.join(home, 'gh');
  remoteBoard(() => ({ github: 'owner/project' }), { nodeTests: true });
  const env = { PATH: `${fakeGh(ghDir)}:${process.env.PATH}` };
  return { ghDir, b: (...args) => boardWith(['--site', 'orch', ...args], env) };
};
// The card's build, closed by its PR's opening, as the board launched it: a Claude session it can resume.
const inReview = (extra = {}) => {
  setA1({ lane: 'review', phase: null, ...extra });
  write(recordFile(), { started: new Date(Date.now() - 60_000).toISOString(), done: new Date().toISOString(), kind: 'claude', model: 'opus', worktree: { path: worktree(), branch: 'me/orch/a1', repo: path.join(home, 'clone') }, session: { id: 's1', pid: null, log: 's1.log' } });
};

test('builder resume on an In Review task with an open PR moves it to In Progress, and its builder done returns it to In Review on the same PR, its owner step kept', async (t) => {
  onHome(t);
  const { ghDir, b } = onGitHub();
  launched('orch', 'w/A1');
  assert.equal((await b('builder', 'start', 'w/A1', '--kind', 'build')).code, 0);
  commit(worktree(), 'work.txt', 'built\n', 'feat: work\n\nRefs: A1');
  const opened = await b('builder', 'done', 'w/A1', '--summary', 'Built it.', '--text', 'Checked it.', '--title', 'feat(board): the work', '--owner-step', 'Flip the flag');
  assert.equal(opened.code, 0, opened.err);
  assert.deepEqual([itemOf().lane, itemOf().prs, itemOf().owner_step], ['review', [{ number: 100 }], 'Flip the flag']);
  write(recordFile(), { ...record(), session: { id: 's1', pid: null, log: 's1.log' } });

  const r = await b('builder', 'resume', 'w/A1', '--text', 'Rename the button');
  assert.equal(r.code, 0, r.err);
  assert.equal(r.out, 'A1: the board resumes its builder in its own session\n');
  assert.deepEqual([itemOf().lane, itemOf().owner_step], ['progress', 'Flip the flag']);
  assert.ok(threadOf().some((l) => l.text === 'Moved to In Progress: its builder resumes on its open PR #100'), JSON.stringify(threadOf().slice(-3)));
  assert.deepEqual([record().rerun.text, record().rerun.pr], ['Rename the button', 100]);
  assert.deepEqual(newsOf(record()), [['orchestrator', 'Rename the button']]);
  assert.equal((await store.shownCard(site('orch'), 'w/A1')).lane, 'progress', 'the rerun mark reads as building, so no settle moves it back');

  const taken = await store.takeRerun(site('orch'), 'w/A1');
  assert.equal(taken.news[0], 'New on w/A1 while you build: the orchestrator wrote: Rename the button');
  assert.equal(record().done, undefined, 'its record is open again');
  await taken.resumed(true);

  commit(worktree(), 'more.txt', 'renamed\n', 'fix: rename the button\n\nRefs: A1');
  const again = await b('builder', 'done', 'w/A1', '--summary', 'Renamed it.', '--text', 'Checked the rename.');
  assert.equal(again.code, 0, again.err);
  assert.match(again.out, /A1: pushed me\/orch\/a1 to PR #100/);
  assert.equal(calls(ghDir).filter((a) => a[0] === 'pr' && a[1] === 'create').length, 1, 'no second PR');
  assert.deepEqual([itemOf().lane, itemOf().prs, itemOf().owner_step], ['review', [{ number: 100 }], 'Flip the flag']);
});

// A rebase run that handed back on the task's open PR with a judgment call, as the board launched it, having committed
// files past what the PR holds. → {ghDir, b}
const rebaseHandedBack = async (files = {}) => {
  const gh = onGitHub();
  launched('orch', 'w/A1');
  assert.equal((await gh.b('builder', 'start', 'w/A1', '--kind', 'build')).code, 0);
  commit(worktree(), 'work.txt', 'built\n', 'feat: work\n\nRefs: A1');
  const opened = await gh.b('builder', 'done', 'w/A1', '--summary', 'Built it.', '--text', 'Checked it.', '--title', 'feat(board): the work');
  assert.equal(opened.code, 0, opened.err);
  for (const [file, content] of Object.entries(files)) commit(worktree(), file, content, `fix: ${file}\n\nRefs: A1`);
  setA1({ rebase_run: { pr: 100, base: 'main', conflict: 'a@b', at: new Date().toISOString() } });
  const now = new Date().toISOString();
  write(recordFile(), { ...record(), label: 'Rebase', done: now, handed_back: now, calls: [{ at: now, text: 'Rebase left a failing test' }], session: { id: 's1', pid: null, log: 's1.log' } });
  write(at('kickflip', 'github-state.json'), { prs: { 'owner/project#100': { state: 'OPEN', isDraft: false, checks: { state: 'pass' }, reviews: {} } } });
  return gh;
};
const built = async () => buildBoard(await readSnapshot(site('orch'), await outsideData(site('orch')))).items;
const card = async () => (await built()).find((i) => i.key === 'w/A1');
const resumesDue = async () => launchesDue(await built()).filter((d) => d.run === 'rerun').map((d) => d.key);
// A test of the change's own, failing.
const FAILS = { 'work.test.mjs': "import test from 'node:test';\ntest('work', () => { throw new Error('work breaks'); });\n" };

test('builder resume on a task whose rebase run handed back moves it to In Progress, its resume due to launch, and it reads In Review again once up', async (t) => {
  onHome(t);
  const { b } = await rebaseHandedBack();
  assert.equal((await card()).lane, 'review');

  assert.equal((await b('builder', 'resume', 'w/A1', '--text', 'Fix the test')).code, 0);
  assert.equal((await card()).lane, 'progress', 'no settle moves it back');
  assert.deepEqual(await resumesDue(), ['w/A1']);

  const taken = await store.takeRerun(site('orch'), 'w/A1');
  assert.equal((await card()).lane, 'progress', 'still while it launches');
  await taken.resumed(true);
  assert.equal((await card()).lane, 'review', 'a running rebase run shows In Review');
  assert.equal(itemOf().rebase_run.pr, 100, 'the resumed run is still the rebase run');
});

test('a refused merge after a rebase run handed back resumes its builder', async (t) => {
  onHome(t);
  const { b } = await rebaseHandedBack(FAILS);
  assert.equal(itemOf().lane, 'review');

  const refused = await b('builder', 'verified', 'w/A1');
  assert.equal(refused.code, 1, refused.out);
  assert.match(refused.err, /The board resumes its builder with that\.\n$/);
  assert.equal(record().rerun.from, 'land');
  assert.equal(newsOf(record())[0][0], 'land');
  assert.deepEqual(await resumesDue(), ['w/A1']);
});

test('builder verified drops a resume that has not started, says which words its builder never read, and the build lands', async (t) => {
  onHome(t);
  const { b } = await rebaseHandedBack();
  assert.equal((await b('builder', 'resume', 'w/A1', '--text', 'Rename the button')).code, 0);

  const verified = await b('builder', 'verified', 'w/A1');
  assert.equal(verified.code, 0, verified.err);
  assert.match(verified.out, /A1: pushed me\/orch\/a1 to PR #100/);
  assert.deepEqual([record().rerun, newsOf(record())], [undefined, []]);
  assert.ok(threadOf().some((l) => l.text === 'Resume dropped, so the builder never read: Rename the button'), JSON.stringify(threadOf().slice(-5)));
});

test("a resumed build's brief says its finish pushes to its open PR", () => {
  const brief = rerunBrief({ ref: 'A1', worktree: '/tree', news: ['New on w/A1 while you build: the orchestrator wrote: Rename it'], from: 'orchestrator', pr: 100 });
  assert.match(brief, /^The orchestrator resumes your build of task A1 on its open PR #100 to change it\./);
  assert.match(brief, /with no new calls it pushes to PR #100 and the task goes back to In Review/);
  assert.match(brief, /Rename it$/);
});

test("builder resume on an In Review task with an open PR makes its worktree again when it is gone, on the PR's branch", async (t) => {
  onHome(t);
  const { b } = onGitHub();
  const clone = path.join(home, 'clone');
  git(clone, 'branch', 'me/orch/a1', 'main');
  inReview({ prs: [{ number: 100 }] });
  const r = await b('builder', 'resume', 'w/A1', '--text', 'Rename the button');
  assert.equal(r.code, 0, r.err);
  assert.equal(r.out, 'A1: the board resumes its builder in its own session\n');
  assert.equal(git(worktree(), 'symbolic-ref', '--short', 'HEAD'), 'me/orch/a1');
  assert.deepEqual([itemOf().lane, record().rerun.pr, record().worktree.path], ['progress', 100, worktree()]);
});
