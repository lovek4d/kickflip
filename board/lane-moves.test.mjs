// The orchestrator's own moves between In Progress, In Review and back out of Done: item reopen, item review, and
// builder resume on an In Review task with no open PR
// ([Every lane move but into Done and out of Todo is the orchestrator's](../docs/adr/2026-12-18-1652-every-lane-move-but-into-done-and-out-of-todo-is-the-orchestrators.md)).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { stampEnv } from './actor.mjs';
import { movesOf } from './domain.mjs';
import * as store from './store.mjs';
import { boardWith, commit, git, heldBoard, home, at, itemOf, launched, newsOf, onHome, onOrch, read, record, scratchRepo, site, threadOf, ticketCli, boardWorktree as worktree, write } from './board-fixture.mjs';
import { issueEdits } from '../shared/fake-gh.mjs';

const waveFile = () => at('waves', 'w', 'wave.json');
const setA1 = (fields) => { const w = read(waveFile()); Object.assign(w.items.find((i) => i.id === 'A1'), fields); write(waveFile(), w); };
const recordFile = () => at('waves', 'w', 'agents', 'A1.json');
const ago = (minutes) => new Date(Date.now() - 60_000 * minutes).toISOString();
const build = (extra = {}) => write(recordFile(), { started: ago(9), kind: 'claude', model: 'opus', worktree: { path: worktree(), branch: 'me/orch/a1', repo: path.join(home, 'repo') }, session: { id: 's1', pid: null, log: 's1.log' }, ...extra });
const ok = async (...args) => { const r = await onOrch(...args); assert.equal(r.code, 0, r.err); return r; };
const refused = async (args, why) => {
  const before = fs.readFileSync(waveFile(), 'utf8');
  const r = await onOrch(...args);
  assert.equal(r.code, 1, r.out);
  assert.match(r.err, why);
  assert.equal(fs.readFileSync(waveFile(), 'utf8'), before, 'a refusal changes nothing');
};
// The lane the card shows, with no move left for the settle pass to make back.
const settledIn = async (lane) => {
  const card = await store.shownCard(site('orch'), 'w/A1');
  assert.equal(card.lane, lane);
  assert.deepEqual(movesOf({ items: [card] }).filter((m) => m.to !== lane), [], 'no settle moves it back');
  return card;
};
const lastLine = () => threadOf().at(-1);

test('item reopen takes a Done task back to In Review, its line naming the orchestrator and why', async (t) => {
  onHome(t);
  setA1({ lane: 'done', phase: 'closed', closed_at: ago(5), owner_closed: true });
  const r = await ok('item', 'reopen', 'w/A1', '--text', 'its release note names the old flag');
  assert.equal(r.out, 'A1: reopened, In Review\n');
  assert.deepEqual([itemOf().lane, typeof itemOf().reopened_at, itemOf().owner_closed], ['review', 'string', undefined]);
  assert.deepEqual([lastLine().kind, lastLine().text, lastLine().who, lastLine().actor], ['move', 'Moved to In Review: reopened, its release note names the old flag', 'claude', { role: 'orchestrator' }]);
  await settledIn('review');
});

test("item reopen reopens the task's ticket, as the owner's Reopen does", async (t) => {
  const { saveBoardSettings, gh, ghAnswers, cli, item, err } = await ticketCli(t);
  await saveBoardSettings(site('audit'), { tickets: { source: 'github' } });
  const file = site('audit', 'data', 'items.json');
  write(file, { ...read(file), repo: 'o/r', items: [{ id: 'R1', title: 'feat: one', lane: 'done', phase: 'closed', closed_at: ago(5), ticket: '#60' }] });
  ghAnswers.view = { state: 'CLOSED', assignees: [{ login: 'love' }] };
  assert.equal(await cli('item', 'reopen', 'audit/R1', '--text', 'one more look'), 0, err.join('\n'));
  assert.deepEqual(issueEdits(gh), [['reopen', 60]]);
  assert.equal(item('R1').lane, 'review');
});

test('item reopen refuses a task not in Done, one whose every PR closed unmerged, no reason, and any agent but the orchestrator', async () => {
  setA1({ lane: 'review', phase: null, nothing_landed_at: ago(5) });
  await refused(['item', 'reopen', 'w/A1', '--text', 'x'], /A1 is In Review, not Done, so there is nothing to reopen/);
  setA1({ lane: 'done', phase: 'closed', closed_at: ago(5), nothing_landed_at: undefined });
  await refused(['item', 'reopen', 'w/A1'], /--text/);
  setA1({ prs: [{ repo: 'o/r', number: 100 }] });
  write(path.join(home, '.claude', 'kickflip', 'github-state.json'), { prs: { 'o/r#100': { state: 'CLOSED', isDraft: false, checks: { total: 0, fail: 0, pending: 0, state: 'none' }, reviews: {} } } });
  await refused(['item', 'reopen', 'w/A1', '--text', 'x'], /every PR of A1 closed unmerged, so it can't reopen; file the work as a new task/);
  setA1({ prs: undefined });
  const r = await boardWith(['--site', 'orch', 'item', 'reopen', 'w/A1', '--text', 'x'], stampEnv('builder', { key: 'w/A1', agent: 'main', label: 'Builder' }));
  assert.equal(r.code, 1);
  assert.match(r.err, /only the orchestrator/);
  assert.equal(itemOf().lane, 'done');
});

test("item review sends an In Progress task with no builder running to In Review, waiting for the owner's Done", async (t) => {
  onHome(t);
  setA1({ lane: 'progress', phase: 'reading', next: 'Write it up' });
  build({ done: ago(3) });
  const r = await ok('item', 'review', 'w/A1', '--text', 'the docs already answer it');
  assert.equal(r.out, "A1: sent to In Review, waiting for the owner's Done\n");
  assert.deepEqual([itemOf().lane, typeof itemOf().nothing_landed_at, itemOf().land.state, itemOf().land.sha, itemOf().next], ['review', 'string', 'landed', undefined, undefined]);
  assert.deepEqual([lastLine().kind, lastLine().text, lastLine().actor], ['move', 'Moved to In Review: sent to review, the docs already answer it', { role: 'orchestrator' }]);
  const card = await settledIn('review');
  assert.deepEqual([card.waitsOn, card.next], ['owner', 'Tap Done']);
});

test('item review takes a task whose build the orchestrator stopped, closing its record', async (t) => {
  onHome(t);
  setA1({ lane: 'progress', phase: 'building' });
  build({ stopped: ago(2) });
  await ok('item', 'review', 'w/A1', '--text', 'no longer needed');
  assert.equal(typeof record().done, 'string');
  await settledIn('review');
});

test('item review refuses a running or resuming build, a handed-back one, one waiting to land, a task with a PR and one not In Progress', async () => {
  const review = ['item', 'review', 'w/A1', '--text', 'x'];
  setA1({ lane: 'progress', phase: 'building' });
  build();
  await refused(review, /A1's Builder still runs: stop it with builder stop, or wait for it to finish/);
  build({ done: ago(3), handed_back: ago(3), rerun: { at: ago(1), from: 'orchestrator', text: 'Again' } });
  await refused(review, /still runs/);
  build({ done: ago(3), handed_back: ago(3), calls: [{ at: ago(4), text: 'Kept it' }] });
  await refused(review, /A1's build handed back: finish it with builder verified, or send it back with builder resume/);
  build({ done: ago(3), verified: { at: ago(4) } });
  await refused(review, /A1's verified build waits to land/);
  build({ done: ago(3) });
  setA1({ pushed: { branch: 'a1', at: ago(2) } });
  await refused(review, /A1 is In Review, not In Progress/);
  setA1({ pushed: undefined, lane: 'todo', phase: 'ready' });
  fs.rmSync(recordFile());
  await refused(review, /A1 is Todo, not In Progress/);
  setA1({ lane: 'done', phase: 'closed', closed_at: ago(1) });
  await refused(review, /A1 is Done, not In Progress/);
});

test('builder resume takes a task back from In Review with nothing landed, and its finish lands what the builder then commits', async (t) => {
  onHome(t);
  const repo = scratchRepo();
  launched('orch', 'w/A1');
  await ok('builder', 'start', 'w/A1', '--worktree', '--repo', repo);
  write(recordFile(), { ...record(), session: { id: 's9', pid: null, log: 's9.log' }, verified: { at: new Date().toISOString() } });
  await ok('builder', 'done', 'w/A1', '--summary', 'Looked.', '--text', 'Nothing to change.');
  assert.equal(itemOf().lane, 'review');

  const r = await ok('builder', 'resume', 'w/A1', '--text', 'Add the note after all');
  assert.equal(r.out, 'A1: the board resumes its builder in its own session\n');
  assert.deepEqual([itemOf().lane, itemOf().nothing_landed_at, itemOf().land], ['progress', undefined, undefined]);
  assert.equal(lastLine().text, 'Moved to In Progress: its builder resumes in its worktree');
  assert.deepEqual([record().rerun.text, record().rerun.pr, newsOf(record())], ['Add the note after all', undefined, [['orchestrator', 'Add the note after all']]]);
  await settledIn('progress');

  const taken = await store.takeRerun(site('orch'), 'w/A1');
  assert.match(taken.news[0], /Add the note after all/);
  await taken.resumed(true);
  commit(worktree(), 'shared/notes.md', 'noted\n', 'feat: note it\n\nRefs: A1');
  await ok('builder', 'done', 'w/A1', '--summary', 'Added it.', '--text', 'Read it back.');
  assert.deepEqual([itemOf().lane, git(repo, 'show', 'main:shared/notes.md')], ['done', 'noted']);
});

test("builder resume takes a verified build back from waiting for the owner's Merge, which is off until its builder finishes again", async (t) => {
  onHome(t);
  const repo = scratchRepo();
  heldBoard();
  launched('orch', 'w/A1');
  await ok('builder', 'start', 'w/A1', '--worktree', '--repo', repo);
  write(recordFile(), { ...record(), session: { id: 's9', pid: null, log: 's9.log' } });
  commit(worktree(), 'shared/notes.md', 'branch\n', 'feat: work\n\nRefs: A1');
  await ok('builder', 'done', 'w/A1', '--summary', 'Built it.', '--text', 'Checked it.');
  assert.ok(itemOf().merge_ready);

  await ok('builder', 'resume', 'w/A1', '--text', 'Rename it');
  assert.deepEqual([itemOf().lane, itemOf().merge_ready, itemOf().land], ['progress', undefined, undefined]);
  await settledIn('progress');

  await (await store.takeRerun(site('orch'), 'w/A1')).resumed(true);
  commit(worktree(), 'shared/notes.md', 'renamed\n', 'fix: rename\n\nRefs: A1');
  await ok('builder', 'done', 'w/A1', '--summary', 'Renamed it.', '--text', 'Checked it.');
  assert.deepEqual([itemOf().lane, Boolean(itemOf().merge_ready)], ['review', true]);
});

test('builder resume refuses an In Review task whose build landed, is landing, or whose worktree is gone, and moves nothing', async () => {
  const resume = ['builder', 'resume', 'w/A1', '--text', 'x'];
  build({ done: ago(3) });
  setA1({ lane: 'review', phase: null, landed_sha: 'abc1234', land: { state: 'landed', since: ago(2), sha: 'abc1234' } });
  await refused(resume, /A1's build landed, so builder resume has nothing to resume; file the rework as a new task/);
  setA1({ landed_sha: undefined, merge_ready: { branch: 'me/orch/a1', at: ago(2) }, land: { state: 'landing', since: ago(1), run: { pid: process.pid } } });
  await refused(resume, /A1 is landing: stop it with land stop first, or wait for it/);
  setA1({ merge_ready: undefined, nothing_landed_at: ago(2), land: { state: 'landed', since: ago(2) } });
  await refused(resume, /A1's worktree .* is gone, so its builder can't resume there/);
  assert.equal(record().rerun, undefined);
});
