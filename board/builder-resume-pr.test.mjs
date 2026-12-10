// builder resume on an In Review task with an open PR takes it back to In Progress, its builder resuming in its own
// session and worktree, and its builder done pushing to the same PR
// (docs/adr/2026-12-10-1028-builder-resume-takes-an-in-review-task-back-to-building-on-its-open-pr.md).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fakeGh, calls } from '../shared/fake-gh.mjs';
import { rerunBrief } from './headless.mjs';
import * as store from './store.mjs';
import { boardWith, home, at, site, write, read, commit, boardWorktree as worktree, launched, record, itemOf, threadOf, remoteBoard, onHome } from './board-fixture.mjs';

const recordFile = () => at('waves', 'w', 'agents', 'A1.json');
const setA1 = (fields) => { const file = at('waves', 'w', 'wave.json'); const w = read(file); Object.assign(w.items.find((i) => i.id === 'A1'), fields); write(file, w); };
const onGitHub = () => {
  const ghDir = path.join(home, 'gh');
  remoteBoard(() => ({ github: 'owner/project' }));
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
  assert.deepEqual(record().news.map((n) => [n.from, n.text]), [['orchestrator', 'Rename the button']]);
  assert.equal((await store.shownCard(site('orch'), 'w/A1')).lane, 'progress', 'the rerun mark reads as building, so no settle moves it back');

  const taken = await store.takeRerun(site('orch'), 'w/A1');
  assert.equal(taken.news[0], 'New on w/A1 while you build: the orchestrator wrote: Rename the button');
  assert.equal(record().done, undefined, 'its record is open again');

  commit(worktree(), 'more.txt', 'renamed\n', 'fix: rename the button\n\nRefs: A1');
  const again = await b('builder', 'done', 'w/A1', '--summary', 'Renamed it.', '--text', 'Checked the rename.');
  assert.equal(again.code, 0, again.err);
  assert.match(again.out, /A1: pushed me\/orch\/a1 to PR #100/);
  assert.equal(calls(ghDir).filter((a) => a[0] === 'pr' && a[1] === 'create').length, 1, 'no second PR');
  assert.deepEqual([itemOf().lane, itemOf().prs, itemOf().owner_step], ['review', [{ number: 100 }], 'Flip the flag']);
});

test("a resumed build's brief says its finish pushes to its open PR", () => {
  const brief = rerunBrief({ ref: 'A1', worktree: '/tree', news: ['New on w/A1 while you build: the orchestrator wrote: Rename it'], pr: 100 });
  assert.match(brief, /^The orchestrator resumes your build of task A1 on its open PR #100 to change it\./);
  assert.match(brief, /with no new calls it pushes to PR #100 and the task goes back to In Review/);
  assert.match(brief, /Rename it$/);
});

test('builder resume refuses an In Review task with no open PR, saying why: a landed one, a merged PR, a gone worktree', async () => {
  inReview();
  assert.match((await boardWith(['--site', 'orch', 'builder', 'resume', 'w/A1', '--text', 'x'])).err,
    /A1 is In Review with no PR: on a board that lands without pull requests that means its build landed, so builder resume has no PR to push to; file the rework as a new task/);
  const { b } = onGitHub();
  inReview({ prs: [{ number: 100, merged_at: new Date().toISOString() }] });
  assert.match((await b('builder', 'resume', 'w/A1', '--text', 'x')).err, /A1's PR #100 is merged, so builder resume has no open PR to push to; file the rework as a new task/);
  inReview({ prs: [{ number: 100 }] });
  write(recordFile(), { ...record(), worktree: { path: path.join(home, 'gone'), branch: 'me/orch/a1', repo: path.join(home, 'clone') } });
  assert.match((await b('builder', 'resume', 'w/A1', '--text', 'x')).err, /A1's worktree .*gone is gone, so its builder can't resume there/);
  assert.equal(itemOf().lane, 'review', 'a refusal moves nothing');
});

test('builder resume still refuses a Done task', async () => {
  inReview();
  setA1({ lane: 'done' });
  assert.match((await boardWith(['--site', 'orch', 'builder', 'resume', 'w/A1', '--text', 'x'])).err, /builder resume takes a task In Progress, or In Review with an open PR; A1 is in done/);
});
