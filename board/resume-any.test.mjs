// builder resume takes any In Review or Done task back to In Progress, its builder working where its last build left off
// ([Builder resume takes any task In Review or Done back](../docs/adr/2026-12-25-0245-builder-resume-takes-any-task-in-review-or-done-back.md)).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as store from './store.mjs';
import { carryWork, unlandedWork } from './carry-work.mjs';
import { buildBoard, launchesDue, movesOf } from './domain.mjs';
import { releaseLaunch } from './headless.mjs';
import { launchState,recordedWorktree, revive, tick } from './runs.mjs';
import { outsideData, readSnapshot } from './snapshot.mjs';
import { at, boardWorktree, branches, commit, failing, finishWith, git, home, itemOf, launched, onHome, onOrch, passing, read, record, scratchRepo, site, threadOf, ticketCli, write } from './board-fixture.mjs';
import { issueEdits } from '../shared/fake-gh.mjs';

const KEY = 'w/A1';
const orch = () => site('orch');
const waveFile = () => at('waves', 'w', 'wave.json');
const recordFile = () => at('waves', 'w', 'agents', 'A1.json');
const setA1 = (fields) => { const w = read(waveFile()); Object.assign(w.items.find((i) => i.id === 'A1'), fields); write(waveFile(), w); };
const ok = async (...args) => { const r = await onOrch(...args); assert.equal(r.code, 0, r.err); return r; };
const resume = (text = 'Handle the empty list') => ok('builder', 'resume', KEY, '--text', text);
const moves = () => threadOf().filter((m) => m.kind === 'move').map((m) => m.text);
const settledIn = async (lane) => {
  const card = await store.shownCard(orch(), KEY);
  assert.equal(card.lane, lane);
  assert.deepEqual(movesOf({ items: [card] }).filter((m) => m.to !== lane), [], 'no settle moves it back');
};

// A1 built by its own builder on the scratch repo, with a session to resume, and file committed on its branch.
async function built(t, { file = 'work.txt' } = {}) {
  onHome(t);
  const repo = scratchRepo();
  const manifest = read(at('kickflip', 'manifest.json'));
  manifest.sites.orch.owner = { repo };
  write(at('kickflip', 'manifest.json'), manifest);
  launched('orch', KEY);
  await ok('builder', 'start', KEY, '--kind', 'build');
  releaseLaunch(orch(), KEY);
  // A build with nothing to land goes to review once it is verified.
  write(recordFile(), { ...record(), session: { id: 's1', pid: null, log: 's1.log' }, ...(file ? {} : { verified: { at: new Date().toISOString() } }) });
  if (file) commit(boardWorktree(), file, 'built\n', 'feat: work\n\nRefs: A1');
  return repo;
}
const finish = (...more) => ok('builder', 'done', KEY, '--summary', 'Built it.', '--text', 'Checked it.', ...more);
// The board server's launch pass, then its minute check. → {prompts: what each builder it launched was told, logged}
async function pass() {
  const [prompts, logged] = [[], []];
  const launch = async ({ prompt, log }) => { prompts.push(prompt); return { pid: process.pid, sessionId: 's2', log }; };
  const io = { launch, log: (e) => logged.push(e) };
  const items = async () => buildBoard(await readSnapshot(orch(), await outsideData(orch()), { items: true })).items;
  const now = await items();
  await tick(orch(), now, io, launchesDue(now, await launchState(orch())));
  await revive(orch(), items, io);
  return { prompts, logged };
}

const LANES = {
  'In Review': {},
  Done: { lane: 'done', phase: 'closed', closed_at: new Date().toISOString(), closed: { by: 'tap', at: new Date().toISOString() } },
};
// Each lane where its fields decide something: where the build goes on, whether the rework is counted and whether the
// ticket reopens. The cases after the loop take the same path from either.
for (const [lane, fields] of Object.entries(LANES)) {
  test(`from ${lane}, a build that never landed resumes in its own session and worktree, and its finish lands what the builder then commits`, async (t) => {
    const repo = await built(t, { file: null });
    await finish();
    setA1(fields);
    const tree = record().worktree;
    assert.equal((await resume()).out, 'A1: the board resumes its builder in its own session\n');
    assert.deepEqual([record().rerun.text, record().worktree, itemOf().nothing_landed_at], ['Handle the empty list', tree, undefined]);
    assert.equal(moves().at(-1), 'Moved to In Progress: its builder resumes in its worktree');
    await settledIn('progress');

    await (await store.takeRerun(orch(), KEY)).resumed(true);
    commit(boardWorktree(), 'work.txt', 'built\n', 'feat: work\n\nRefs: A1');
    await finish();
    assert.deepEqual([itemOf().lane, git(repo, 'show', 'main:work.txt')], ['done', 'built']);
  });

  // [A folder with no .git never blocks a worktree](../docs/adr/2026-12-31-1020-a-closing-task-stops-its-tests-and-a-leftover-folder-never-blocks-a-resume.md)
  for (const landed of [false, true]) {
    test(`from ${lane}, a build that ${landed ? 'landed' : 'never landed'} resumes past a leftover folder in its worktree's place`, async (t) => {
      const repo = await built(t, landed ? {} : { file: null });
      await finish();
      if (fs.existsSync(boardWorktree())) git(repo, 'worktree', 'remove', '--force', boardWorktree());
      write(path.join(boardWorktree(), 'node_modules', '.vite', 'results.json'), '{}');
      setA1(landed && lane !== 'Done' ? { lane: 'review', phase: null, closed_at: undefined, reopened_at: new Date().toISOString() } : fields);
      await resume();
      assert.equal(git(boardWorktree(), 'symbolic-ref', '--short', 'HEAD'), record().worktree.branch);
      assert.equal(fs.existsSync(path.join(boardWorktree(), 'node_modules')), false);
      assert.equal(threadOf().filter((m) => m.line === 'leftover-moved').length, 1);
      await settledIn('progress');
    });

    test(`from ${lane}, a build that ${landed ? 'landed' : 'never landed'} leaves a clone in its worktree's place alone, and names it`, async (t) => {
      const repo = await built(t, landed ? {} : { file: null });
      await finish();
      if (fs.existsSync(boardWorktree())) git(repo, 'worktree', 'remove', '--force', boardWorktree());
      git(repo, 'clone', '--quiet', repo, boardWorktree());
      setA1(landed && lane !== 'Done' ? { lane: 'review', phase: null, closed_at: undefined, reopened_at: new Date().toISOString() } : fields);
      const r = await onOrch('builder', 'resume', KEY, '--text', 'More');
      assert.equal(r.code, 1);
      assert.match(r.err, /A1 has a \.git but is no worktree of .*; move it away first/);
      assert.equal(git(boardWorktree(), 'symbolic-ref', '--short', 'HEAD'), 'main');
    });
  }

  test(`from ${lane}, a build that never landed whose worktree and branch are gone starts again from main`, async (t) => {
    const repo = await built(t, { file: null });
    await finish();
    const { branch } = record().worktree;
    git(repo, 'worktree', 'remove', boardWorktree());
    git(repo, 'branch', '-D', branch);
    commit(repo, 'later.txt', 'later\n', 'feat: later');
    setA1(fields);
    await resume();
    assert.deepEqual([record().dispatched, record().done, itemOf().rework_run.text], ['hub', undefined, 'Handle the empty list']);
    assert.equal(git(record().worktree.path, 'rev-parse', 'HEAD'), git(repo, 'rev-parse', 'main'));
    await settledIn('progress');
  });

  test(`from ${lane}, a landed build gets a new one on a new branch from main, and lands again`, async (t) => {
    const repo = await built(t);
    const { branch } = record().worktree;
    await finish('--owner-step', 'Flip the flag');
    // An owner step holds a landed task In Review; one the owner tapped Done has none.
    if (lane === 'Done') setA1({ ...fields, owner_step: undefined });
    assert.equal((await store.shownCard(orch(), KEY)).lane, lane === 'Done' ? 'done' : 'review');
    const step = itemOf().owner_step;
    const landed = itemOf().landed_sha;
    assert.equal((await resume()).out, 'A1: back In Progress, the board starts a new builder on a branch of its own\n');
    assert.deepEqual([record().worktree.branch, record().dispatched, record().session, itemOf().owner_step], [`${branch}-2`, 'hub', undefined, step]);
    assert.deepEqual([itemOf().reworks, itemOf().rework_run.text], [2, 'Handle the empty list']);
    const { model } = record();
    assert.deepEqual(read(path.join(orch(), 'data', 'headless-builders.json'))[KEY], { kind: 'claude', ...(model ? { model } : {}), pid: null, relaunched: false }, 'the board server launches it');
    assert.ok(threadOf().some((m) => m.text === 'Passed to the builder: Handle the empty list'));
    assert.equal(git(record().worktree.path, 'rev-parse', 'HEAD'), git(repo, 'rev-parse', 'main'));
    assert.equal(moves().at(-1), 'Moved to In Progress: its check failed or more was asked, so a new builder starts on a new branch');
    await settledIn('progress');

    const { prompts } = await pass();
    assert.equal(prompts.length, 1);
    assert.match(prompts[0], /earlier build is in main already/);
    assert.match(prompts[0], /Handle the empty list/);
    await ok('builder', 'start', KEY);
    commit(record().worktree.path, 'work.txt', 'again\n', 'fix: empty list\n\nRefs: A1');
    await finish();
    assert.equal(git(repo, 'show', 'main:work.txt'), 'again');
    assert.notEqual(itemOf().landed_sha, landed);
    assert.equal(itemOf().rework_run, undefined);
    assert.equal(itemOf().owner_step, step, 'the step is owed again');
    await settledIn(step ? 'review' : 'done');
  });
}

test('from In Review, a build that never landed whose worktree is gone goes on in a new one on its branch', async (t) => {
  const repo = await built(t, { file: null });
  await finish();
  commit(boardWorktree(), 'kept.txt', 'kept\n', 'feat: kept');
  const { branch } = record().worktree;
  git(repo, 'worktree', 'remove', boardWorktree());
  await resume();
  assert.equal(git(boardWorktree(), 'symbolic-ref', '--short', 'HEAD'), branch);
  assert.ok(fs.existsSync(path.join(boardWorktree(), 'kept.txt')));
  assert.equal(record().rerun.text, 'Handle the empty list');
  await settledIn('progress');
});

for (const [state, how] of Object.entries({ MERGED: /in main already/, CLOSED: /closed/ })) {
  test(`from In Review, a build whose PR is ${state.toLowerCase()} gets a new one on a new branch from main`, async (t) => {
    const repo = await built(t);
    const { branch } = record().worktree;
    const now = new Date().toISOString();
    const merged = state === 'MERGED';
    write(recordFile(), { ...record(), done: now });
    git(repo, 'worktree', 'remove', '--force', boardWorktree());
    write(at('kickflip', 'github-state.json'), { prs: { 'o/r#7': { state, ...(merged ? { mergedAt: now } : { updatedAt: now }) } } });
    const pr = { repo: 'o/r', number: 7, ...(merged ? { merged_at: now } : {}) };
    setA1({ lane: 'review', phase: null, prs: [pr] });
    await resume();
    assert.equal(record().worktree.branch, `${branch}-2`);
    assert.equal(git(record().worktree.path, 'rev-parse', 'HEAD'), git(repo, 'rev-parse', 'main'));
    assert.deepEqual([itemOf().prs, itemOf().closed_prs], merged ? [[pr], undefined] : [undefined, [pr]]);
    await settledIn('progress');
    assert.match((await pass()).prompts[0], how);
  });
}

test('from In Review, a landed build whose worktree holds work that never landed goes on there, brought up to main', async (t) => {
  const repo = await built(t);
  const { branch, path: tree } = record().worktree;
  await finish();
  if (!fs.existsSync(tree)) git(repo, 'worktree', 'add', '--quiet', '-B', branch, tree, 'main');
  commit(tree, 'more.txt', 'more\n', 'feat: more');
  write(path.join(tree, 'loose.txt'), 'loose\n');
  commit(repo, 'later.txt', 'later\n', 'feat: later');
  setA1({ lane: 'review', phase: null, closed_at: undefined, reopened_at: new Date().toISOString() });
  assert.equal((await resume()).out, 'A1: back In Progress, the board starts a new builder on the work that never landed\n');
  assert.deepEqual([record().worktree.path, record().worktree.branch], [tree, `${branch}-2`]);
  assert.equal(git(tree, 'symbolic-ref', '--short', 'HEAD'), `${branch}-2`);
  assert.equal(git(tree, 'rev-parse', 'HEAD~1'), git(repo, 'rev-parse', 'main'));
  assert.deepEqual([git(tree, 'log', '-1', '--format=%s'), git(tree, 'status', '--porcelain')], ['feat: more', '?? loose.txt']);
  assert.equal(itemOf().rework_run.work, 'carried');
  await settledIn('progress');
});

test('a resume after a merge takes up each commit past the merged head, one already pushed too', async (t) => {
  const repo = await built(t);
  const { branch, path: tree } = record().worktree;
  const head = git(tree, 'rev-parse', 'HEAD');
  const now = new Date().toISOString();
  // GitHub squashed the PR onto main, then its branch had one more push and one more commit.
  commit(repo, 'work.txt', 'built\n', 'feat: work (#7)');
  commit(tree, 'pushed.txt', 'pushed\n', 'feat: pushed');
  git(repo, 'update-ref', `refs/remotes/origin/${branch}`, git(tree, 'rev-parse', 'HEAD'));
  commit(tree, 'local.txt', 'local\n', 'feat: local');
  write(recordFile(), { ...record(), done: now });
  setA1({ ...LANES.Done, prs: [{ repo: 'o/r', number: 7, merged_at: now, head }] });
  assert.equal((await resume()).out, 'A1: back In Progress, the board starts a new builder on the work that never landed\n');
  assert.deepEqual([record().worktree.path, record().worktree.branch, itemOf().rework_run.work], [tree, `${branch}-2`, 'carried']);
  assert.deepEqual(git(tree, 'log', '--format=%s', 'main..HEAD').split('\n'), ['feat: local', 'feat: pushed']);
});

test('work that conflicts with main stays on its own commits, and a start undone puts the worktree back', async (t) => {
  const repo = await built(t);
  const tree = await recordedWorktree(orch(), KEY);
  write(path.join(tree.path, 'loose.txt'), 'loose\n');
  commit(repo, 'work.txt', 'other\n', 'feat: clash');
  setA1({ reworks: 2 });
  const before = [git(tree.path, 'rev-parse', 'HEAD'), git(tree.path, 'status', '--porcelain')];
  const state = () => [git(tree.path, 'rev-parse', 'HEAD'), git(tree.path, 'status', '--porcelain')];
  const { work, sent } = await unlandedWork(orch(), 'A1', tree, []);
  assert.ok(work);
  const made = await carryWork(orch(), 'A1', tree, sent);
  assert.deepEqual([made.how, made.branch, state()], ['conflicts', `${tree.branch}-2`, before]);
  await made.undo();
  assert.deepEqual([git(tree.path, 'symbolic-ref', '--short', 'HEAD'), state()], [tree.branch, before]);

  // With no conflict the rebase moves the commit, and the undo moves it back.
  git(repo, 'reset', '--quiet', '--hard', 'HEAD~1');
  commit(repo, 'later.txt', 'later\n', 'feat: later');
  const carried = await carryWork(orch(), 'A1', tree, sent);
  assert.equal(carried.how, 'carried');
  assert.notEqual(state()[0], before[0]);
  await carried.undo();
  assert.deepEqual([git(tree.path, 'symbolic-ref', '--short', 'HEAD'), state()], [tree.branch, before]);
});

test("a landed task's ticket reopens as it goes back", async (t) => {
  const { saveBoardSettings, gh, ghAnswers, cli, item, err } = await ticketCli(t);
  // The setting asks for a board on GitHub, as the fixture's is until the scratch repo takes its place.
  await saveBoardSettings(site('audit'), { tickets: { source: 'github' } });
  const repo = scratchRepo();
  const manifest = read(at('kickflip', 'manifest.json'));
  manifest.sites.audit.owner = { repo };
  write(at('kickflip', 'manifest.json'), manifest);
  const file = site('audit', 'data', 'items.json');
  const landed = { lane: 'done', phase: 'closed', closed_at: new Date().toISOString(), landed_sha: git(repo, 'rev-parse', 'main') };
  write(file, { ...read(file), repo: 'o/r', items: [{ id: 'R1', title: 'feat: one', ticket: '#60', ...landed }] });
  ghAnswers.view = { state: 'CLOSED', assignees: [{ login: 'love' }] };
  assert.equal(await cli('builder', 'resume', 'audit/R1', '--text', 'Rename it'), 0, err.join('\n'));
  assert.deepEqual([issueEdits(gh), item('R1').lane], [[['reopen', 60]], 'progress']);
});

test('a start the board refuses puts the task back as it was', async (t) => {
  const repo = await built(t);
  await finish('--owner-step', 'Flip the flag');
  write(at('kickflip', 'settings.json'), { paused_until: 'forever' });
  const [item, rec, refs] = [itemOf(), record(), branches(repo)];
  const r = await onOrch('builder', 'resume', KEY, '--text', 'x');
  assert.equal(r.code, 1, r.out);
  assert.deepEqual([itemOf(), record(), branches(repo)], [item, rec, refs]);
  await settledIn('review');
});

const landing = (tests) => finishWith({ runTests: async () => {
  const first = await resume('Make it a button');
  assert.match(first.out, /^A1: it is landing, so the board keeps your words and starts its builder with them once that ends/);
  await resume('And blue');
  assert.deepEqual(itemOf().resume_waits.said.map((s) => s.text), ['Make it a button', 'And blue'], 'kept on the task, so a server restart loses none');
  assert.ok(threadOf().some((m) => m.text === 'Goes to a builder once its merge ends: Make it a button'));
  return tests.runTests();
} });

test('words sent while a task lands wait for the land, and a new build starts with them once it has landed', async (t) => {
  const repo = await built(t);
  const landed = await landing(passing());
  assert.equal(landed.code, 0, landed.err);
  assert.equal(git(repo, 'show', 'main:work.txt'), 'built');
  assert.equal(itemOf().lane, 'done');
  const { prompts } = await pass();
  assert.equal(prompts.length, 1);
  assert.match(prompts[0], /Make it a button\nAnd blue/);
  assert.equal(itemOf().resume_waits, undefined);
  assert.match(record().worktree.branch, /-2$/);
  await settledIn('progress');
});

test('words sent while a task lands reach its builder when the land fails', async (t) => {
  const repo = await built(t);
  assert.equal((await landing(failing())).code, 1);
  assert.equal(git(repo, 'log', '-1', '--format=%s', 'main'), 'base');
  const { prompts } = await pass();
  assert.equal(prompts.length, 1);
  assert.match(prompts[0], /Make it a button\nAnd blue/);
  assert.equal(itemOf().resume_waits, undefined);
  await settledIn('progress');
});

test('a stop, or the owner marking the task Done, drops the words that wait', async (t) => {
  await built(t);
  await finish();
  const said = { at: '2026-12-24T10:00:00.000Z', text: 'x' };
  setA1({ resume_waits: { said: [said] } });
  await ok('agent', 'stop', KEY);
  assert.equal(itemOf().resume_waits, undefined);
  setA1({ closed: { by: 'tap', at: '2026-12-24T11:00:00.000Z' }, closed_at: '2026-12-24T11:00:00.000Z', resume_waits: { said: [said] } });
  const { prompts, logged } = await pass();
  assert.deepEqual([prompts, itemOf().resume_waits, itemOf().lane], [[], undefined, 'done']);
  assert.deepEqual(logged.filter((e) => e.call === 'builder-resume').map((e) => e.result), ['dropped']);
});

test("words wait for a last run still going, whose place a new build would take", async (t) => {
  await built(t);
  await finish();
  // The closed run's process, still up, is this test's own, launched when this one started: a run counts as its process
  // only within a minute of its launch (headless.mjs launchedAgents), and on a busy host this file takes longer.
  write(path.join(home, '.claude', 'kickflip', 'logs', 's1.log'), '{"type":"assistant"}\n');
  write(recordFile(), { ...record(), session: { id: 's1', pid: process.pid, log: 's1.log', at: new Date(performance.timeOrigin).toISOString() } });
  assert.match((await resume()).out, /its last run is still going, so the board keeps your words/);
  await pass();
  assert.deepEqual([itemOf().lane, itemOf().resume_waits.said.length], ['done', 1]);
  write(recordFile(), { ...record(), session: { id: 's1', pid: null, log: 's1.log' } });
  await pass();
  assert.equal(itemOf().resume_waits, undefined);
  await settledIn('progress');
});
