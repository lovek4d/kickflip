// [One module moves a Todo task between its phases](../docs/adr/2026-12-23-0158-one-module-moves-a-todo-task-between-its-phases.md)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { onHome, read, site, wave, write } from './board-fixture.mjs';
import { PHASES } from './domain.mjs';
import { discuss, planAgain } from './questions.mjs';
import { moveTodo, TODO_PHASES } from './todo-phase.mjs';

const WAS = '2026-12-20T10:00:00.000Z';
const AT = '2026-12-23T10:00:00.000Z';
const START = { by: 'tap', at: WAS };
const SORTED = Object.keys(TODO_PHASES).filter((phase) => phase !== 'triaging');
const OWNERS = { kind: 'prototype', at: WAS, tap: true };
const WRITTEN = { kind: 'visual', at: WAS, brief: { at: WAS } };
// A card in `phase` that carries everything any step could have left on it.
/** @param {string | undefined} phase @param {object} [more] @returns {any} */
const full = (phase, more = {}) => ({
  id: 'T1', lane: 'todo', phase, go_ahead: START, staged_at: WAS, ready_at: WAS, unfiled: true, filed_held: true,
  briefs: [{ kind: 'grill', at: WAS }, OWNERS, WRITTEN], ...more,
});
const moved = (item, to, how = {}) => { moveTodo(item, to, { at: AT, ...how }); return item; };

test('the table has a row for every Todo phase but New, which a task has by having none', () => {
  assert.deepEqual(Object.keys(TODO_PHASES), [...PHASES.todo].filter((phase) => phase !== 'new'));
});

// What a task carries once it is in each phase, whichever phase it came from.
const CARRIES = {
  backlog: { briefs: [OWNERS, WRITTEN] },
  discussing: { briefs: [OWNERS, WRITTEN] },
  grilling: {},
  prototyping: {},
  reading: {},
  staging: { staged_at: AT, go_ahead: START },
  ready: { ready_at: AT, go_ahead: START },
};
for (const to of SORTED) {
  test(`a task moved to ${to} carries only what ${to} has, from every other phase`, () => {
    for (const from of [undefined, ...Object.keys(TODO_PHASES)].filter((phase) => phase !== to)) {
      const item = full(from, to === 'discussing' ? { talked_at: WAS } : {});
      const { briefs, talked_at } = item;
      moved(item, to);
      assert.deepEqual(JSON.parse(JSON.stringify(item)), { id: 'T1', lane: 'todo', phase: to, briefs, ...(talked_at ? { talked_at } : {}), ...CARRIES[to] }, `from ${from ?? 'new'}`);
    }
  });
}

test('a task that stays in its phase keeps the time it entered it', () => {
  assert.equal(moved(full('ready'), 'ready').ready_at, WAS);
  assert.equal(moved(full('staging'), 'staging').staged_at, WAS);
});

test('discussing reads backlog until the owner wrote on the task', () => {
  assert.equal(moved({ id: 'T1', phase: 'grilling' }, 'discussing').phase, 'backlog');
  assert.equal(moved({ id: 'T1', phase: 'grilling', talked_at: WAS }, 'discussing').phase, 'discussing');
});

test("a task back in its conversation owes only the owner's own requests, or nothing with dropAsked", () => {
  assert.deepEqual(moved(full('grilling'), 'discussing', { dropAsked: true }).briefs, [WRITTEN]);
  assert.equal(moved({ id: 'T1', phase: 'grilling', briefs: [OWNERS] }, 'discussing', { dropAsked: true }).briefs, undefined);
});

test("with owes, a task that newly enters a planner's phase owes that planner's brief; one already there doesn't", () => {
  for (const [phase, kind] of [['grilling', 'grill'], ['prototyping', 'prototype'], ['reading', 'reader']]) {
    assert.deepEqual(moved({ id: 'T1' }, phase, { owes: true }).briefs, [{ kind, at: AT }]);
    assert.equal(moved({ id: 'T1', phase }, phase, { owes: true }).briefs, undefined);
    assert.equal(moved({ id: 'T1' }, phase).briefs, undefined);
  }
  assert.equal(moved({ id: 'T1' }, 'staging', { owes: true, by: 'tap' }).briefs, undefined);
});

test("a move ends the ask for the owner's tap, and makes the one it is given", () => {
  const ask = { waits_on_owner: { on: 'close', at: WAS } };
  assert.equal(moved(full('ready', ask), 'discussing').waits_on_owner, undefined);
  assert.deepEqual(moved(full('ready', ask), 'discussing', { waitsOn: 'implement' }).waits_on_owner, { on: 'implement', at: AT });
});

test('an ask leaves New once, as it is first sorted, and the move says so', () => {
  const item = { id: 'T1', from_ask: 'a1' };
  assert.deepEqual([moveTodo(item, 'triaging', { at: WAS }), item.sorted_at], [false, undefined]);
  assert.deepEqual([moveTodo(item, 'grilling', { at: AT }), item.sorted_at], [true, AT]);
  assert.deepEqual([moveTodo(item, 'discussing'), item.sorted_at], [false, AT]);
  const own = { id: 'T2' };
  assert.deepEqual([moveTodo(own, 'grilling'), own.sorted_at], [false, undefined]);
});

test('a phase the table lacks throws and leaves the task as it was', () => {
  for (const to of ['new', 'building', 'toString']) {
    const item = full('ready');
    assert.throws(() => moveTodo(item, to), new RegExp(`T1 can't move to "${to}"`));
    assert.deepEqual(item, full('ready'));
  }
});

test("the owner's request and a planner's end leave nothing of the ready or staged step on the stored task", async (t) => {
  onHome(t);
  const file = site('audit', 'data', 'items.json');
  const stored = () => read(file).items[0];
  write(file, { ...wave(), items: [{ id: 'T1', title: 'feat: one', lane: 'todo', phase: 'ready', ready_at: WAS, staged_at: WAS }] });
  await planAgain(site('audit'), 'audit/T1', 'grill', { text: 'Which phones?' });
  assert.deepEqual([stored().phase, stored().ready_at, stored().staged_at, stored().briefs.map((b) => [b.kind, b.tap])], ['grilling', undefined, undefined, [['grill', true]]]);
  await discuss(site('audit'), 'audit/T1', 'grilling');
  assert.deepEqual([stored().phase, stored().briefs.map((b) => b.kind)], ['discussing', ['grill']], "the owner's own request stays");
});

// cards.mjs writes a phase with its lane (placeIn's setPhase) and files a held ask, domain.mjs sets the drawn card's, and a
// migration writes the stored shape of its day.
test('no other board file sets a Todo phase, its times or its newly filed marks by hand', () => {
  const allowed = { 'todo-phase.mjs': /./, 'migrations.mjs': /./, 'domain.mjs': /it\.phase = phaseOf\(it\)/, 'cards.mjs': /else item\.phase = phase;$|item\.filed_held = true/ };
  const byHand = /\.phase = |\.(?:staged_at|ready_at|filed_held) = |\b(?:staged_at|ready_at): |delete \w+\.(?:staged_at|ready_at|unfiled|filed_held)/;
  const dir = new URL('.', import.meta.url);
  const found = fs.readdirSync(dir).filter((f) => f.endsWith('.mjs') && !f.endsWith('.test.mjs') && f !== 'board-fixture.mjs')
    .flatMap((f) => fs.readFileSync(new URL(f, dir), 'utf8').split('\n').filter((line) => byHand.test(line) && !allowed[f]?.test(line)).map((line) => `${f}: ${line.trim()}`));
  assert.deepEqual(found, []);
});
