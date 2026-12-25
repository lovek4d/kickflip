// Two changes to one task's lists at once both stay
// ([Lists of words merge by their entries](../docs/adr/2026-12-22-1102-lists-of-words-merge-by-their-entries.md)).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { atOnce as writeAtOnce } from '../shared/test-helpers.mjs';
import { at, itemOf, onHome, site, wave, write } from './board-fixture.mjs';
import { tagItem } from './cards.mjs';
import { oweSkill } from './skills.mjs';
import * as store from './store.mjs';

process.env.KICKFLIP_LOCK_RETRY_MS = '0';

const file = () => at('waves', 'w', 'wave.json');
const atOnce = (...writers) => writeAtOnce(file(), writers);
const set = (change) => () => store.setItem(site('orch'), 'w/A1', change);
const other = (id) => ({ id, title: 'feat: other', lane: 'todo', phase: 'discussing' });

function task(t, item = {}) {
  onHome(t);
  write(file(), { ...wave(), items: [{ id: 'A1', title: 'feat: one', lane: 'todo', phase: 'discussing', talked_at: '2026-12-22T10:00:00.000Z', ...item }, other('B1'), other('C1'), other('D1')] });
}

test("two of a task's first blockers added at once both stay", async (t) => {
  task(t);
  await atOnce(set({ deps: 'B1' }), set({ deps: 'C1' }));
  assert.deepEqual(itemOf().deps.sort(), ['B1', 'C1']);
});

test('the last blocker taken off as another is added leaves the new one alone', async (t) => {
  task(t, { deps: ['B1'] });
  await atOnce(set({ deps: '' }), set({ deps: 'B1,C1' }));
  assert.deepEqual(itemOf().deps, ['C1']);
});

test('two tags put on at once both stay', async (t) => {
  task(t, { tags: ['phone'] });
  await atOnce(...['audit', 'perf'].map((tag) => () => tagItem(site('orch'), 'w/A1', /** @type {any} */ ({ tag }))));
  assert.deepEqual(itemOf().tags.sort(), ['audit', 'perf', 'phone']);
});

test('two PRs added at once both stay', async (t) => {
  task(t, { lane: 'review', phase: 'draft', prs: [{ number: 7 }] });
  await atOnce(set({ pr: '8' }), set({ pr: '9' }));
  assert.deepEqual(itemOf().prs.map((p) => p.number).sort(), [7, 8, 9]);
});

test('two prototypes asked for at once are one owed brief with both asks', async (t) => {
  task(t);
  await atOnce(...['blue', 'green'].map((text) => () => store.planAgain(site('orch'), 'w/A1', 'prototype', { text })));
  const { briefs } = itemOf();
  assert.equal(briefs.length, 1);
  assert.deepEqual(briefs[0].asks.map((a) => a.text).sort(), ['blue', 'green']);
});

test("a skill's run asked for as the task changes phase stays beside the phase's brief", async (t) => {
  task(t);
  await atOnce(set({ phase: 'grilling' }), () => oweSkill(site('orch'), 'w/A1', { skill: 'audit' }));
  assert.equal(itemOf().phase, 'grilling');
  assert.deepEqual(itemOf().briefs.map((b) => [b.kind, b.skill]).sort(), [['grill', undefined], ['reader', 'audit']]);
});
