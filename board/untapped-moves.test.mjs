// With the Auto-merge and Close switches off, no command puts a task in Ready, starts its build or closes it without a
// tap of the owner's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { at, boardWorktree, branches, commit, git, heldBoard, home, itemOf, launched, onHome, onOrch, read, scratchRepo, site, tapMerge, wave, worktree, write } from './board-fixture.mjs';
import * as runs from './runs.mjs';
import { movesOf } from './domain.mjs';
import { shownCard } from './cards.mjs';

const recordFile = () => at('waves', 'w', 'agents', 'A1.json');
/** The server's own start of A1's build. @param {any} dispatch */
const startBuild = (dispatch) => runs.startBuilder(site('orch'), 'w/A1', /** @type {any} */ ({ kind: 'build', dispatch }));
const card = (fields) => write(at('waves', 'w', 'wave.json'), { ...wave(), items: [{ id: 'A1', title: 'feat: one', lane: 'todo', ...fields }] });

test('every build start refuses a Todo task that is not ready, saying what makes it so, and leaves it where it was', async () => {
  const starts = [['--dispatch'], ['--dispatch', '--kind', 'build'], ['--dispatch', '--kind', 'claude'], ['--agent', 'two', '--kind', 'build', '--dispatch'], ['--agent', 'bench', '--kind', 'bench'], ['--label', 'Notes'], []];
  for (const phase of [undefined, 'discussing', 'grilling', 'staging']) {
    card({ phase });
    const before = itemOf();
    for (const flags of starts) {
      const r = await onOrch('builder', 'start', 'w/A1', ...flags);
      assert.equal(r.code, 1, `${phase} ${flags.join(' ')}`);
      assert.match(r.err, phase === 'staging' ? /^w\/A1 reads staging, not ready, so no build starts on it: check it, then run item set w\/A1 --phase ready --text / : new RegExp(`^w/A1 reads ${phase ?? 'new'}, not ready, so no build starts on it: ask for the owner's Start with thread w/A1 --text ".*" --implement`));
    }
    assert.deepEqual([itemOf(), fs.existsSync(at('waves', 'w', 'agents'))], [before, false]);
  }
});

test('a ready task, a build under way and a planner on a task in discussion still start', async () => {
  card({ phase: 'ready', ready_at: '2026-12-18T10:00:00.000Z' });
  assert.equal((await onOrch('builder', 'start', 'w/A1', '--dispatch', '--kind', 'build')).code, 0);
  assert.deepEqual([itemOf().lane, itemOf().todo_phase], ['progress', 'ready']);
  // The agent's own start takes the launch up, and one with another name works beside it.
  assert.equal((await onOrch('builder', 'start', 'w/A1', '--kind', 'build')).code, 0);
  assert.equal((await onOrch('builder', 'start', 'w/A1', '--agent', 'two', '--kind', 'build', '--dispatch')).code, 0);
  for (const kind of ['grill', 'prototype', 'reader']) {
    card({ phase: 'discussing' });
    fs.rmSync(at('waves', 'w', 'agents'), { recursive: true, force: true });
    const r = await onOrch('builder', 'start', 'w/A1', '--dispatch', '--kind', kind);
    assert.equal(r.code, 0, r.err);
    assert.equal(itemOf().lane, 'todo');
  }
});

test("the server's pull starts a ready task and no other; the owner's own tap starts one that isn't", async (t) => {
  onHome(t);
  card({ phase: 'discussing' });
  await assert.rejects(startBuild('hub'), /reads discussing, not ready/);
  assert.equal(itemOf().lane, 'todo');
  await startBuild('tap');
  assert.equal(itemOf().lane, 'progress');
  fs.rmSync(recordFile());
  card({ phase: 'ready' });
  await startBuild('hub');
  assert.equal(itemOf().lane, 'progress');
});

test('a task back in Todo is in the phase it left, and one never readied or talked about is in Backlog, whoever moves it', async (t) => {
  onHome(t);
  const returned = async (fields, start) => {
    card(fields);
    fs.rmSync(at('waves', 'w', 'agents'), { recursive: true, force: true });
    if (start) await startBuild('tap');
    const shown = { ...await shownCard(site('orch'), 'w/A1'), lane: 'todo' };
    await runs.abandonLaunch(site('orch'), 'w/A1', 'no agent');
    return [itemOf().lane, itemOf().phase, itemOf().todo_phase, shown.todoPhase];
  };
  assert.deepEqual(await returned({ phase: 'ready', ready_at: '2026-12-18T10:00:00.000Z' }, true), ['todo', 'ready', undefined, 'ready']);
  assert.deepEqual(await returned({ phase: 'discussing' }, true), ['todo', 'discussing', undefined, 'discussing']);
  // Cards that left Todo before it was kept: one once readied, and one that never was.
  assert.deepEqual(await returned({ lane: 'progress', phase: 'building', ready_at: '2026-12-18T10:00:00.000Z' }), ['todo', 'ready', undefined, 'ready']);
  assert.deepEqual(await returned({ lane: 'progress', phase: 'building' }), ['todo', 'backlog', undefined, 'backlog']);
});

test("the settle pass moves a task back to Todo in the phase it left", () => {
  const item = (phase, todoPhase) => ({ kind: 'work', key: 'w/A1', lane: 'todo', phase, todoPhase, storedLane: 'review', storedPhase: null, deps: [] });
  assert.deepEqual(movesOf({ items: [item('discussing', 'discussing')] }).map((m) => [m.to, m.phase]), [['todo', 'discussing']]);
});

test('land --dir on a board task holds for the owner’s Merge with Auto-merge off, and closes it with it on', async () => {
  const repo = scratchRepo();
  heldBoard();
  card({ phase: 'ready' });
  launched('orch', 'w/A1');
  // A build whose record is in a folder off the board: land --dir names that folder.
  const off = path.join(home, 'off');
  const started = await onOrch('builder', 'start', 'w/A1', '--worktree', '--repo', repo, '--dir', off);
  assert.equal(started.code, 0, started.err);
  const tree = [worktree(), boardWorktree()].find((dir) => fs.existsSync(dir));
  commit(tree, 'work.txt', 'built\n', 'feat(board): work');
  const main = git(repo, 'rev-parse', 'main');
  const held = await onOrch('land', 'w/A1', '--dir', off, '--text', 'Checked.');
  assert.equal(held.code, 0, held.err);
  assert.match(held.out, /verified; waits for your Merge/);
  assert.deepEqual([itemOf().lane, git(repo, 'rev-parse', 'main'), fs.existsSync(tree)], ['review', main, true]);

  write(site('orch', 'board.json'), { ...read(site('orch', 'board.json')), auto_merge: true });
  const landed = await onOrch('land', 'w/A1', '--dir', off, '--text', 'Checked.');
  assert.equal(landed.code, 0, landed.err);
  assert.equal(itemOf().lane, 'done');
  assert.deepEqual([fs.existsSync(tree), branches(repo)], [false, ['main']]);
});

test("the owner's Merge on a task held by land --dir lands that folder's build", async () => {
  const repo = scratchRepo();
  heldBoard();
  card({ phase: 'ready' });
  launched('orch', 'w/A1');
  const off = path.join(home, 'off');
  assert.equal((await onOrch('builder', 'start', 'w/A1', '--worktree', '--repo', repo, '--dir', off)).code, 0);
  const tree = [worktree(), boardWorktree()].find((dir) => fs.existsSync(dir));
  commit(tree, 'work.txt', 'built\n', 'feat(board): work');
  assert.equal((await onOrch('land', 'w/A1', '--dir', off, '--text', 'Checked.')).code, 0);
  assert.equal(itemOf().merge_ready.dir, off);
  tapMerge();
  const merged = await onOrch('merge', 'w/A1');
  assert.equal(merged.code, 0, merged.err);
  assert.equal(git(repo, 'show', 'main:work.txt'), 'built');
  assert.deepEqual([itemOf().lane, itemOf().closed.by], ['done', 'land']);
});

test('land --dir refuses while the folder’s build has judgment calls nobody verified', async () => {
  const repo = scratchRepo();
  card({ phase: 'ready' });
  const off = path.join(home, 'off');
  assert.equal((await onOrch('builder', 'start', 'w/A1', '--worktree', '--repo', repo, '--dir', off)).code, 0);
  assert.equal((await onOrch('builder', 'call', 'w/A1', 'Found: a thing', '--dir', off)).code, 0);
  const r = await onOrch('land', 'w/A1', '--dir', off, '--text', 'Checked.');
  assert.match(r.err, /w\/A1 has judgment calls nobody verified yet/);
  assert.notEqual(itemOf().lane, 'done');
});
