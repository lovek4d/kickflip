// [Each task keeps when it waited on the owner](../docs/adr/2026-12-20-2045-each-task-keeps-when-it-waited-on-the-owner.md):
// how a closed task's time splits, and the figures command's tasks line.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { splitTime } from './task-times.mjs';
import { board, site, write } from './board-fixture.mjs';

// Local times, so a task's day is the day written here.
const at = (hour, day = '2026-12-08') => new Date(`${day}T${String(hour).padStart(2, '0')}:00:00`).toISOString();
const span = (from, to) => ({ from: at(from), to: to && at(to) });
const HOUR = 3_600_000;
const hours = (split) => Object.fromEntries(Object.entries(split).map(([k, ms]) => [k, ms / HOUR]));
const split = (runs, waits) => hours(splitTime({ created: at(0), closed: at(10), runs, waits }));

test("a task's time is the agents', the owner's and the queue's, and they add up to it", () => {
  assert.deepEqual(split([span(1, 3)], [span(4, 7)]), { ms: 10, owner_ms: 3, agents_ms: 2, queue_ms: 5 });
  assert.deepEqual(split([], []), { ms: 10, owner_ms: 0, agents_ms: 0, queue_ms: 10 });
});

test('waits that overlap count once, and time an agent works is the agents\'', () => {
  assert.deepEqual(split([], [span(1, 5), span(2, 3), span(4, 6)]), { ms: 10, owner_ms: 5, agents_ms: 0, queue_ms: 5 });
  assert.deepEqual(split([span(2, 4), span(3, 5)], [span(1, 8)]), { ms: 10, owner_ms: 4, agents_ms: 3, queue_ms: 3 });
});

test('only the time between made and closed counts, and a wait with no end runs to the close', () => {
  const created = at(4);
  assert.deepEqual(hours(splitTime({ created, closed: at(10), runs: [span(1, 5), span(9, 12)], waits: [span(2, 3), span(7)] })), { ms: 6, owner_ms: 2, agents_ms: 2, queue_ms: 2 });
});

function closedTasks() {
  const run = (from, to) => ({ log: `builder-${from}`, role: 'builder', kind: 'claude', model: 'opus', started: at(from), ended: to && at(to), ms: 1, cost: 0, tokens: null, end: 'finished' });
  const question = (id, extra) => ({ id: `q-${id}`, topic: `item:audit/${id}`, question: 'Which?', options: [], ...extra });
  write(site('audit', 'data', 'items.json'), { items: [
    { id: 'A1', title: 'feat: one', lane: 'done', created: at(0), closed_at: at(10), owner_waits: [{ on: 'implement', from: at(1), to: at(3) }, { on: 'merge', from: at(8), to: at(9) }] },
    { id: 'A2', title: 'feat: open', lane: 'todo', created: at(0), owner_waits: [{ on: 'implement', from: at(1) }] },
  ] });
  write(site('audit', 'data', 'done-archive.json'), { cards: [{ key: 'audit/A3', file: 'audit', closed_at: at(6, '2026-12-09'), asks: [],
    item: { id: 'A3', title: 'fix: three', lane: 'done', created: at(0, '2026-12-09'), closed_at: at(6, '2026-12-09') },
    questions: [question('A3', { asked_at: at(1, '2026-12-09'), resolved: 'Sent', resolved_at: at(2, '2026-12-09') }), question('A3', { asked_at: at(3, '2026-12-09'), resolved: 'An old one' })] }] });
  // The question overlaps the Implement wait by an hour.
  write(site('audit', 'data', 'owner.json'), { topics: [], items: [question('A1', { asked_at: at(2), resolved: 'Sent', resolved_at: at(4) })] });
  write(site('audit', 'data', 'agents', 'A1.json'), { label: 'Builder', started: at(5), done: at(8), runs: [run(5, 7), run(7, null)] });
  // A record from before runs were kept.
  write(site('audit', 'data', 'agents', 'A3@grill.json'), { label: 'Grill', kind: 'grill', started: at(4, '2026-12-09'), done: at(5, '2026-12-09') });
}
const figures = (...args) => board('--site', 'audit', 'figures', '--since', '2026-12-07', '--until', '2026-12-10', ...args);

test('figures splits the time of each task on the day it closed, and totals them', async () => {
  closedTasks();
  const r = await figures();
  assert.equal(r.code, 0, r.err);
  assert.equal(r.out.slice(0, r.out.indexOf('\ntotal\n')).replace(/\n {2}runs:.*\n {4}builder:.*/g, ''), `audit, 2026-12-07 to 2026-12-10
2026-12-08
  tasks: 1 task closed · 10 h 0 m in all · 4 h 0 m waiting on you · 2 h 0 m agents working · 4 h 0 m in a queue
    audit/A1 feat: one: 10 h 0 m in all · 4 h 0 m waiting on you · 2 h 0 m agents working · 4 h 0 m in a queue
2026-12-09
  tasks: 1 task closed · 6 h 0 m in all · 1 h 0 m waiting on you · 1 h 0 m agents working · 4 h 0 m in a queue
    audit/A3 fix: three: 6 h 0 m in all · 1 h 0 m waiting on you · 1 h 0 m agents working · 4 h 0 m in a queue`);
  const total = r.out.slice(r.out.indexOf('\ntotal\n'));
  assert.match(total, / {2}tasks: 2 tasks closed · 16 h 0 m in all · 5 h 0 m waiting on you · 3 h 0 m agents working · 8 h 0 m in a queue\n/);
  assert.doesNotMatch(total, /audit\/A1/, 'each task is listed under the day it closed');
});

test('figures --json holds each task of a period and of the total', async () => {
  closedTasks();
  const { boards: [b] } = JSON.parse((await figures('--json')).out);
  const { tasks } = b.periods.find((p) => p.from === '2026-12-08');
  assert.deepEqual(tasks, { count: 1, ms: 10 * HOUR, owner_ms: 4 * HOUR, agents_ms: 2 * HOUR, queue_ms: 4 * HOUR,
    by_task: [{ key: 'audit/A1', title: 'feat: one', closed: at(10), ms: 10 * HOUR, owner_ms: 4 * HOUR, agents_ms: 2 * HOUR, queue_ms: 4 * HOUR }] });
  assert.deepEqual([b.total.tasks.count, b.total.tasks.by_task.map((t) => t.key)], [2, ['audit/A1', 'audit/A3']]);
});
