// A reopened task nothing was ever built for goes back to Todo, and reads as the Todo task it is
// ([A reopened task never built goes back to Todo](../docs/adr/2026-12-31-2140-a-reopened-task-never-built-goes-back-to-todo.md)).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { startBoard } from '../shared/start-board.mjs';
import { neverBuilt, movesOf } from './domain.mjs';
import { returnUnbuilt } from './lane-moves.mjs';
import { addQuestions } from './questions.mjs';
import * as store from './store.mjs';
import { at, onHome, onOrch, read, site, threadOf, write, itemOf } from './board-fixture.mjs';

const waveFile = () => at('waves', 'w', 'wave.json');
const setA1 = (fields) => { const w = read(waveFile()); Object.assign(w.items.find((i) => i.id === 'A1'), fields); write(waveFile(), w); };
const recordFile = () => at('waves', 'w', 'agents', 'A1.json');
const ok = async (...args) => { const r = await onOrch(...args); assert.equal(r.code, 0, r.err); return r; };
const ago = (minutes) => new Date(Date.now() - 60_000 * minutes).toISOString();
// A1 closed as a task nothing was built for, as the orchestrator's Done or a join leaves it, with fields over that.
const closedA1 = (fields = {}) => {
  fs.rmSync(recordFile(), { force: true });
  setA1({ lane: 'done', phase: 'closed', closed_at: ago(5), closed: { by: 'switch', at: ago(5) }, go_ahead: undefined, reopened_at: undefined, reopened_unbuilt: undefined, ...fields });
};
const built = () => write(recordFile(), { started: ago(30), done: ago(20), kind: 'claude', model: 'opus' });
const ownerReopen = () => store.recordOwnerTap(site('orch'), 'card-reopen', { key: 'w/A1' });
const card = () => store.shownCard(site('orch'), 'w/A1');
const lastMove = () => threadOf().filter((m) => m.kind === 'move').at(-1).text;
const settled = async () => assert.deepEqual(movesOf({ items: [await card()] }).filter((m) => m.to !== itemOf().lane), [], 'no settle moves it');

test('never built is no build record, branch, PR, push, land or merge', () => {
  const planner = { kind: 'grill', started: ago(9) };
  assert.equal(neverBuilt({}, []), true);
  assert.equal(neverBuilt({}, [planner]), true, 'a planner builds nothing');
  for (const item of [{ branch: 'me/a1' }, { prs: [{ number: 1 }] }, { closed_prs: [{ number: 1 }] }, { pushed: { branch: 'me/a1' } }, { landed_sha: 'a'.repeat(40) }, { merge_ready: { branch: 'me/a1' } }]) {
    assert.equal(neverBuilt(item, []), false, Object.keys(item)[0]);
  }
  assert.equal(neverBuilt({}, [planner, { kind: 'claude', started: ago(9) }]), false);
});

test("the owner's Reopen and item reopen take a task never built back to Todo, discussing, its Start owed again", async (t) => {
  onHome(t);
  closedA1();
  assert.equal((await card()).unbuilt, true, 'what the page draws the tap from');
  await ownerReopen();
  assert.deepEqual([itemOf().lane, itemOf().phase, itemOf().go_ahead, itemOf().closed], ['todo','discussing', undefined, undefined]);
  assert.equal(lastMove(), 'Moved to Todo: you reopened it');
  assert.deepEqual([(await card()).lane, (await card()).reopened, (await card()).finished], ['todo', false, false]);
  await settled();

  closedA1();
  const r = await ok('item', 'reopen', 'w/A1', '--text', 'the join was too wide');
  assert.equal(r.out, 'A1: reopened, Todo\n');
  assert.equal(lastMove(), 'Moved to Todo: reopened, the join was too wide');
  await settled();
});

test('a task built, landed or not, still reopens into In Review', async (t) => {
  onHome(t);
  for (const fields of [{ landed_sha: 'a'.repeat(40) }, {}]) {
    closedA1(fields);
    built();
    await ownerReopen();
    assert.deepEqual([itemOf().lane, (await card()).reopened], ['review', true]);
  }
});

test('an unbuilt reopened task takes its Start, stays marked reopened for its close, and takes a Done', async (t) => {
  onHome(t);
  closedA1();
  await ownerReopen();
  assert.equal(typeof itemOf().reopened_at, 'string');
  await store.stageImplement(site('orch'), 'w/A1', { text: '' }, 'tap');
  assert.deepEqual([itemOf().phase, itemOf().go_ahead?.by], ['staging', 'tap']);
  await store.recordOwnerTap(site('orch'), 'card-done', { key: 'w/A1' });
  assert.deepEqual([itemOf().lane, itemOf().reopened_at, itemOf().reopened_unbuilt], ['done', undefined, undefined]);
});

test('an unbuilt reopened task keeps its block and its open question, and its waiters wait on it again', async (t) => {
  onHome(t);
  closedA1();
  await ownerReopen();
  await ok('item', 'set', 'w/A1', '--blocked-by', 'ENG-1');
  write(waveFile(), { ...read(waveFile()), items: [...read(waveFile()).items, { id: 'A2', title: 'feat: two', lane: 'todo', phase: 'discussing', deps: ['A1'] }] });
  await addQuestions(site('orch'), { id: 'q1', topic: 'item:w/A1', question: 'Which one?', options: [{ id: 'A', label: 'This' }, { id: 'B', label: 'That' }] });
  const c = await card();
  assert.deepEqual([c.lane, c.blocked, c.questions?.open], ['todo', true, 1]);
  assert.deepEqual((await store.shownCard(site('orch'), 'w/A2')).blockedBy.map((d) => d.key), ['w/A1']);
  // Building, it still hasn't delivered anything.
  setA1({ lane: 'progress', phase: 'building', blocked_by: undefined });
  built();
  assert.equal((await card()).finished, false);
});

test('a task already stuck In Review moves to Todo, one that was built stays', async (t) => {
  onHome(t);
  const stuck = { lane: 'review', phase: null, closed: undefined, reopened_at: ago(3) };
  closedA1(stuck);
  built();
  assert.equal(await returnUnbuilt(site('orch'), 'w/A1'), false);
  assert.equal(itemOf().lane, 'review');
  closedA1(stuck);
  assert.equal(await returnUnbuilt(site('orch'), 'w/A1'), true);
  assert.deepEqual([itemOf().lane, itemOf().phase], ['todo', 'discussing']);
  assert.equal(lastMove(), 'Moved to Todo: reopened, and nothing was ever built for it');
  assert.equal(await returnUnbuilt(site('orch'), 'w/A1'), false);
});

test("the board server's own pass moves a stuck task", async (t) => {
  onHome(t);
  closedA1({ lane: 'review', phase: null, closed: undefined, reopened_at: ago(3) });
  const board = await startBoard(t, { site: site('orch') });
  await board.settled();
  assert.equal(itemOf().lane, 'todo');
});
