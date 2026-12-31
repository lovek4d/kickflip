// With the Auto-merge and Close switches off, no command puts a task in Ready, starts its build or closes it without a
// tap of the owner's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { at, itemOf, onHome, onOrch, site, wave, write } from './board-fixture.mjs';
import * as runs from './runs.mjs';
import { movesOf } from './domain.mjs';
import { shownCard } from './cards.mjs';

// The server's own start of A1's build.
const startBuild = () => runs.startBuilder(site('orch'), 'w/A1', { kind: 'build', dispatch: 'hub' });
const card = (fields) => write(at('waves', 'w', 'wave.json'), { ...wave(), items: [{ id: 'A1', title: 'feat: one', lane: 'todo', ...fields }] });

test('every build start refuses a Todo task that is not ready, saying what makes it so, and leaves it where it was', async () => {
  const starts = [['--dispatch'], ['--dispatch', '--kind', 'build'], ['--dispatch', '--kind', 'claude'], ['--agent', 'two', '--kind', 'build', '--dispatch'], ['--agent', 'bench', '--kind', 'bench'], ['--label', 'Notes'], []];
  for (const phase of [undefined, 'discussing', 'staging']) {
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

test("the server's pull starts a ready task and no other", async (t) => {
  onHome(t);
  card({ phase: 'discussing' });
  await assert.rejects(startBuild(), /reads discussing, not ready/);
  assert.equal(itemOf().lane, 'todo');
  card({ phase: 'ready' });
  await startBuild();
  assert.equal(itemOf().lane, 'progress');
});

test('a task back in Todo is in the phase it left, and one never readied or talked about is in Backlog, whoever moves it', async (t) => {
  onHome(t);
  const returned = async (fields, start) => {
    card(fields);
    fs.rmSync(at('waves', 'w', 'agents'), { recursive: true, force: true });
    if (start) await startBuild();
    const shown = { ...await shownCard(site('orch'), 'w/A1'), lane: 'todo' };
    await runs.abandonLaunch(site('orch'), 'w/A1', 'no agent');
    return [itemOf().lane, itemOf().phase, itemOf().todo_phase, shown.todoPhase];
  };
  assert.deepEqual(await returned({ phase: 'ready', ready_at: '2026-12-18T10:00:00.000Z' }, true), ['todo', 'ready', undefined, 'ready']);
  assert.deepEqual(await returned({ lane: 'progress', phase: 'building', todo_phase: 'discussing' }), ['todo', 'discussing', undefined, 'discussing']);
  // Cards that left Todo before it was kept: one once readied, and one that never was.
  assert.deepEqual(await returned({ lane: 'progress', phase: 'building', ready_at: '2026-12-18T10:00:00.000Z' }), ['todo', 'ready', undefined, 'ready']);
  assert.deepEqual(await returned({ lane: 'progress', phase: 'building' }), ['todo', 'backlog', undefined, 'backlog']);
});

test("the settle pass moves a task back to Todo in the phase it left", () => {
  const item = (phase, todoPhase) => ({ kind: 'work', key: 'w/A1', lane: 'todo', phase, todoPhase, storedLane: 'review', storedPhase: null, deps: [] });
  assert.deepEqual(movesOf({ items: [item('discussing', 'discussing')] }).map((m) => [m.to, m.phase]), [['todo', 'discussing']]);
});
