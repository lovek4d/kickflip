// builder resume on a Done task, or one reopened that nothing has built since, starts a new build for the rework
// ([A reopened task whose work restarts goes straight to In Progress](../docs/adr/2026-12-20-2030-a-reopened-task-whose-work-restarts-goes-straight-to-in-progress.md)).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { movesOf } from './domain.mjs';
import * as store from './store.mjs';
import { launchBuilder, releaseLaunch } from './headless.mjs';
import { cardPR } from './card-pr.mjs';
import { addEvents, autoMergeBoard, boardWorktree, commit, git, itemOf, launched, onHome, onOrch, question, read, record, scratchRepo, site, threadOf, at, write } from './board-fixture.mjs';
import { stopBuild } from './stop.mjs';
import { lockWaits, withFileLock } from '../hub/locks.mjs';

const waveFile = () => at('waves', 'w', 'wave.json');
const setA1 = (fields) => { const w = read(waveFile()); Object.assign(w.items.find((i) => i.id === 'A1'), fields); write(waveFile(), w); };
const ok = async (...args) => { const r = await onOrch(...args); assert.equal(r.code, 0, r.err); return r; };
const tracked = () => read(site('orch', 'data', 'headless-builders.json'));
const settledIn = async (lane) => {
  const card = await store.shownCard(site('orch'), 'w/A1');
  assert.equal(card.lane, lane);
  assert.deepEqual(movesOf({ items: [card] }).filter((m) => m.to !== lane), [], 'no settle moves it back');
};

// A1 built and landed on the scratch repo's main by its own builder, so it is Done.
async function landedA1(repo) {
  autoMergeBoard();
  const manifest = read(at('kickflip', 'manifest.json'));
  manifest.sites.orch.owner = { repo };
  write(at('kickflip', 'manifest.json'), manifest);
  launched('orch', 'w/A1');
  await ok('builder', 'start', 'w/A1', '--worktree', '--repo', repo);
  write(at('waves', 'w', 'agents', 'A1.json'), { ...record(), session: { id: 's1', pid: null, log: 's1.log' } });
  commit(boardWorktree(), 'shared/notes.md', 'first\n', 'feat: first\n\nRefs: A1');
  await ok('builder', 'done', 'w/A1', '--summary', 'Built it.', '--text', 'Checked it.');
  assert.equal(itemOf().lane, 'done');
}
const firstBranch = () => itemOf().reworks ? null : record().worktree.branch;

test('builder resume on a Done task moves it straight to In Progress on a fresh branch from main, and its finish lands again', async (t) => {
  onHome(t);
  const repo = scratchRepo();
  await landedA1(repo);
  const was = firstBranch();
  const landedSha = itemOf().landed_sha;

  const r = await ok('builder', 'resume', 'w/A1', '--text', 'Handle the empty list too');
  assert.equal(r.out, 'A1: reopened, the board starts a new builder on a new branch\n');
  const item = itemOf();
  assert.deepEqual([item.lane, item.reworks, item.rework_run.text], ['progress', 2, 'Handle the empty list too']);
  assert.equal(typeof item.reopened_at, 'string');
  const moves = threadOf().filter((m) => m.kind === 'move').map((m) => m.text);
  assert.equal(moves.at(-1), 'Moved to In Progress: reopened, its builder starts on a new branch');
  assert.equal(moves.includes('Moved to In Review: reopened, its builder starts on a new branch'), false);
  assert.equal(threadOf().some((m) => m.text === 'Passed to the builder: Handle the empty list too'), true);
  const rec = record();
  assert.deepEqual([rec.dispatched, rec.done, rec.session], ['hub', undefined, undefined]);
  assert.equal(rec.worktree.branch, `${was}-2`);
  assert.equal(git(rec.worktree.path, 'rev-parse', 'HEAD'), git(repo, 'rev-parse', 'main'));
  assert.deepEqual(tracked()['w/A1'], { kind: 'claude', ...(rec.model ? { model: rec.model } : {}), pid: null, relaunched: false }, 'the board server launches it');
  await settledIn('progress');

  let prompt;
  const launch = async (args) => { prompt = args.prompt; return { pid: process.pid, sessionId: 's2', log: 's2.log' }; };
  releaseLaunch(site('orch'), 'w/A1');
  await launchBuilder(site('orch'), /** @type {any} */ ({ key: 'w/A1', kind: 'claude', model: rec.model }), { launch });
  assert.match(prompt, /was Done and is reopened for more work/);
  assert.match(prompt, /Handle the empty list too/);

  await ok('builder', 'start', 'w/A1');
  commit(rec.worktree.path, 'shared/notes.md', 'second\n', 'fix: empty list\n\nRefs: A1');
  await ok('builder', 'done', 'w/A1', '--summary', 'Handled it.', '--text', 'Checked it.');
  assert.equal(itemOf().lane, 'done');
  assert.equal(itemOf().rework_run, undefined);
  assert.notEqual(itemOf().landed_sha, landedSha);
  assert.equal(fs.readFileSync(`${repo}/shared/notes.md`, 'utf8'), 'second\n');
});

test('a plain reopen still waits In Review, and a resume on it then starts the fresh build', async (t) => {
  onHome(t);
  const repo = scratchRepo();
  await landedA1(repo);
  const was = firstBranch();
  await ok('item', 'reopen', 'w/A1', '--text', 'one more look');
  assert.equal(itemOf().lane, 'review');
  await settledIn('review');
  await ok('builder', 'resume', 'w/A1', '--text', 'Rename the flag');
  assert.deepEqual([itemOf().lane, itemOf().reworks, record().worktree.branch], ['progress', 2, `${was}-2`]);
  await settledIn('progress');
});

// Stops A1's new build once its record is written and before the resume that started it goes on: the start resolves the
// card's answered question there, and waits for the lock on the questions file, held here.
async function stopAsItReopens() {
  const questions = site('orch', 'data', 'owner.json');
  write(questions, { topics: [], items: [question('q1')] });
  addEvents({ id: 'e2', ts: new Date().toISOString(), kind: 'owner-answer', data: { id: 'q1', choice: 'A' } });
  const was = record().started;
  let release;
  const held = withFileLock(questions, () => new Promise((r) => { release = r; }), { heartbeat: true });
  const waiting = new Promise((resolve) => {
    const waited = (file) => { if (file === questions && record().started !== was) { lockWaits.off('wait', waited); resolve(undefined); } };
    lockWaits.on('wait', waited);
  });
  const resumed = store.builderResume(site('orch'), 'w/A1', 'Rename the flag');
  try {
    await Promise.race([waiting, resumed.then(() => assert.fail('the resume never waited for the questions file'))]);
    await stopBuild(site('orch'), 'w/A1');
  } finally { release(); }
  await Promise.all([held, resumed]);
}

for (const from of ['done', 'review']) {
  test(`a stop as a task reopened from ${from} gets its new build leaves it in Todo with the refusal`, async (t) => {
    onHome(t);
    const repo = scratchRepo();
    await landedA1(repo);
    if (from === 'review') await ok('item', 'reopen', 'w/A1', '--text', 'one more look');
    await stopAsItReopens();
    assert.equal(itemOf().lane, 'todo');
    assert.ok(record().done, 'its record is closed');
    assert.equal(threadOf().filter((m) => m.line).at(-1).line, 'build-refused');
    assert.equal(fs.existsSync(site('orch', 'data', 'headless-builders.json')), false, 'nothing is left to launch');
    assert.equal(itemOf().rework_run.text, 'Rename the flag', 'the next start still has the words');
  });
}

test("builder resume on a Done task whose old worktree holds uncommitted work refuses, changing nothing", async (t) => {
  onHome(t);
  const repo = scratchRepo();
  await landedA1(repo);
  const tree = record().worktree.path;
  if (!fs.existsSync(tree)) git(repo, 'worktree', 'add', '--quiet', '-b', record().worktree.branch, tree, 'main');
  fs.writeFileSync(`${tree}/left.txt`, 'work\n');
  const before = fs.readFileSync(waveFile(), 'utf8');
  const r = await onOrch('builder', 'resume', 'w/A1', '--text', 'x');
  assert.equal(r.code, 1);
  assert.match(r.err, /worktree .* holds 1 changed file; land or remove it first/);
  assert.equal(fs.readFileSync(waveFile(), 'utf8'), before);
});

test('a finish after a rework pushes to no PR that already merged', async (t) => {
  onHome(t);
  scratchRepo();
  setA1({ prs: [{ number: 7, merged_at: new Date().toISOString() }] });
  write(waveFile(), { ...read(waveFile()), repo: 'o/r' });
  assert.equal(await cardPR(site('orch'), 'w/A1'), null);
  setA1({ prs: [{ number: 7, merged_at: new Date().toISOString() }, { number: 9 }] });
  assert.equal(await cardPR(site('orch'), 'w/A1'), 9);
});
