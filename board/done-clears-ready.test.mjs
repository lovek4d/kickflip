// [Done clears a task's ready state](../docs/adr/2026-12-21-1900-done-clears-a-tasks-ready-state.md)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { site, write, read, wave, onHome, closeTask } from './board-fixture.mjs';
import * as store from './store.mjs';
import { placeIn } from './cards.mjs';
import { backInTodo } from './lane-of.mjs';
import { MIGRATIONS, runMigrations } from './migrations.mjs';

const file = () => site('audit', 'data', 'items.json');
const archive = () => site('audit', 'data', 'done-archive.json');
const held = () => ({
  phase: 'ready', ready_at: '2026-12-20T20:41:00.000Z', staged_at: '2026-12-20T20:00:00.000Z', todo_phase: 'ready',
  deps: ['T2', 'o/r#4'], deps_ended: { 'o/r#4': { at: '2026-12-20T21:00:00.000Z', how: 'done' } },
  blocked_until: 'the release ships', blocked_until_at: '2026-12-20T20:41:00.000Z', block_time: '2999-01-01T00:00:00.000Z',
});
const HELD = Object.keys(held()).filter((f) => f !== 'phase');
const kept = (item) => HELD.filter((f) => f in item);
const cards = (...items) => write(file(), { ...wave(), items: [...items, { id: 'T2', title: 'feat: blocker', lane: 'todo', phase: 'ready' }] });
const stored = (id) => read(file()).items.find((i) => i.id === id);

test('a move to Done clears the ready and staged state and every blocker, from Todo or from In Progress', () => {
  for (const item of [{ lane: 'todo', ...held() }, { lane: 'progress', ...held(), phase: 'reading' }]) {
    placeIn(item, 'done', undefined, undefined, 'land');
    assert.deepEqual([kept(item), item.phase], [[], 'closed']);
    placeIn(item, 'review');
    assert.equal(backInTodo({ ...item, talked_at: '2026-12-01T00:00:00.000Z' }), 'discussing', 'a reopened task needs a fresh Implement');
  }
});

test("the owner's Done on a ready, blocked task clears them", async (t) => {
  onHome(t);
  cards({ id: 'T1', title: 'feat: one', lane: 'todo', ...held() });
  await store.recordOwnerTap(site('audit'), 'card-done', { key: 'audit/T1' });
  assert.deepEqual([stored('T1').lane, kept(stored('T1'))], ['done', []]);
});

test('a close still names the ready task it was waiting on, whose brief may need the change', async (t) => {
  onHome(t);
  cards({ id: 'T1', title: 'feat: one', lane: 'progress', phase: 'reading', deps: ['T2'] });
  const r = await closeTask('audit', 'audit/T1', { text: 'Done.' });
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(r.out.split('\n').filter((l) => l.startsWith('related ready:')), ['related ready: audit/T2']);
  assert.equal(stored('T1').deps, undefined);
});

test('the done-clears-ready migration clears them on Done cards, archived ones too, and leaves open cards', async (t) => {
  onHome(t);
  cards({ id: 'T1', title: 'feat: one', lane: 'done', ...held(), phase: 'closed' }, { id: 'T3', title: 'feat: open', lane: 'todo', ...held() });
  write(archive(), { cards: [{ key: 'audit/T4', file: 'audit', closed_at: '2026-12-01T00:00:00.000Z', item: { id: 'T4', title: 'feat: old', lane: 'done', ...held(), phase: 'closed' } }] });
  const list = MIGRATIONS.filter((m) => m.id === 'done-clears-ready');
  assert.equal(list.length, 1);
  const run = () => runMigrations('board', { site: site('audit'), list, log: () => {} });
  assert.deepEqual(await run(), ['done-clears-ready']);
  assert.deepEqual([kept(stored('T1')), kept(read(archive()).cards[0].item)], [[], []]);
  assert.deepEqual(kept(stored('T3')), HELD);
  const after = fs.readFileSync(file(), 'utf8') + fs.readFileSync(archive(), 'utf8');
  await list[0].run({ site: site('audit') });
  assert.equal(fs.readFileSync(file(), 'utf8') + fs.readFileSync(archive(), 'utf8'), after);
});
