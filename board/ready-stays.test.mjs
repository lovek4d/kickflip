// docs/adr/2026-12-18-1200-a-ready-task-stays-ready-until-it-is-pulled.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { site, write, read, wave, onHome, closeTask, STARTED } from './board-fixture.mjs';
import * as store from './store.mjs';
import { MIGRATIONS, runMigrations } from './migrations.mjs';

const file = () => site('audit', 'data', 'items.json');
const readyOne = (extra = {}) => ({ id: 'T1', title: 'feat: one', lane: 'todo', phase: 'ready', ready_at: '2026-11-13T20:41:00.000Z', ...STARTED, ...extra });

test('nothing re-stages a ready task on a timer: the expiry is gone', () => {
  assert.equal('restageStaleReady' in store, false);
  assert.equal('READY_EXPIRES_MS' in store, false);
});

test('the drop-ready-main migration drops ready_main from every item and leaves the rest', async (t) => {
  onHome(t);
  write(file(), { ...wave(), items: [readyOne({ ready_main: 'abc' }), readyOne({ id: 'T2' })] });
  const list = MIGRATIONS.filter((m) => m.id === 'drop-ready-main');
  assert.equal(list.length, 1);
  assert.deepEqual(await runMigrations('board', { site: site('audit'), list, log: () => {} }), ['drop-ready-main']);
  assert.deepEqual(read(file()).items, [readyOne(), readyOne({ id: 'T2' })]);
});

test("a close names the open ready or staged tasks related to it, by its relates, blockers and blocked, from the stored relations", async (t) => {
  onHome(t);
  write(file(), { ...wave(), items: [
    { id: 'T1', title: 'feat: landing', lane: 'progress' },
    { id: 'T2', title: 'feat: related, ready', lane: 'todo', phase: 'ready', related: ['T1'] },
    { id: 'T3', title: 'feat: blocked by it, staged', lane: 'todo', phase: 'staging', deps: ['T1'] },
    { id: 'T4', title: 'feat: it blocks this one', lane: 'todo', phase: 'ready' },
    { id: 'T5', title: 'feat: unrelated, ready', lane: 'todo', phase: 'ready' },
    { id: 'T6', title: 'feat: related, discussing', lane: 'todo', phase: 'discussing', related: ['T1'] },
  ] });
  const items = read(file());
  items.items[0].deps = ['T4'];
  write(file(), items);
  const r = await closeTask('audit', 'audit/T1', { text: 'Done.' });
  assert.equal(r.code, 0, r.err);
  const named = r.out.split('\n').filter((l) => l.startsWith('related ready:'));
  assert.deepEqual(named, ['related ready: audit/T2', 'related ready: audit/T3', 'related ready: audit/T4']);
});
