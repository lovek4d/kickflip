// [A task's agents say who it is with, and no phase does](../docs/adr/2026-12-30-1922-a-tasks-agents-say-who-it-is-with-and-no-phase-does.md)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MIGRATIONS, runMigrations } from './migrations.mjs';
import { onHome, read, site, STARTED, write } from './board-fixture.mjs';
import { buildBoard } from './domain.mjs';

const MADE = '2026-12-20T08:00:00.000Z';
const AT = '2026-12-20T09:00:00.000Z';
const NOW = Date.parse('2026-12-30T12:00:00.000Z');
const file = () => site('audit', 'data', 'items.json');
const items = () => read(file()).items;

test('the migration stores each task in a phase that named an agent as discussing, once, and leaves every other task as it is', async (t) => {
  onHome(t);
  const task = (id, more) => ({ id, title: `feat: ${id}`, lane: 'todo', created: MADE, ...more });
  const kept = [
    task('N1', { phase: 'backlog', triaged: { at: AT, phase: 'backlog' } }), task('N2', { phase: 'discussing', talked_at: AT }), task('N3', { phase: 'staging', staged_at: AT, ...STARTED }),
    // A build's own reading step, In Progress.
    task('N4', {}), task('N5', { lane: 'progress', phase: 'reading', todo_phase: 'discussing', ...STARTED }),
  ];
  const brief = { kind: 'reader', at: AT };
  write(file(), { items: [
    task('G1', { phase: 'grilling', triaged: { at: AT, phase: 'grilling' }, waits_on_owner: { on: 'implement', at: AT } }),
    task('P1', { phase: 'prototyping', talked_at: AT, triaged: { at: AT, phase: 'discussing' }, briefs: [{ kind: 'prototype', at: AT }] }),
    task('R1', { phase: 'reading', briefs: [brief, { ...brief, skill: 'tidy' }], waits_on_owner: { on: 'close', at: AT } }),
    task('B1', { lane: 'progress', phase: 'reading', todo_phase: 'grilling', ...STARTED }),
    ...kept,
  ] });
  const list = MIGRATIONS.filter((m) => m.id === 'agent-phases');
  const said = [];
  const migrate = () => runMigrations('board', { site: site('audit'), list, log: (l) => said.push(l), error: (...words) => assert.fail(words.join(' ')) });
  // The word each task's stage reads. Every one of the dropped phases read discussing.
  const wordOf = (it) => (['grilling', 'prototyping', 'reading'].includes(it.phase) && it.lane === 'todo' ? 'discussing' : it.phase);
  const before = items().map(wordOf);
  assert.deepEqual(await migrate(), ['agent-phases']);
  assert.deepEqual(said, ['items.json: 4 tasks to discussing']);
  assert.deepEqual(items(), [
    task('G1', { phase: 'discussing', triaged: { at: AT, phase: 'discussing' }, talked_at: MADE }),
    task('P1', { phase: 'discussing', talked_at: AT, triaged: { at: AT, phase: 'discussing', investigated_at: AT }, briefs: [{ kind: 'prototype', at: AT }] }),
    task('R1', { phase: 'discussing', briefs: [{ ...brief, own: true }, { ...brief, skill: 'tidy' }], waits_on_owner: { on: 'close', at: AT }, talked_at: MADE }),
    task('B1', { lane: 'progress', phase: 'reading', todo_phase: 'discussing', ...STARTED, talked_at: MADE }),
    ...kept,
  ]);
  const built = buildBoard({ now: NOW, owner: {}, events: [], working: {}, prs: {}, files: [{ slug: 'audit', agents: {}, itemFile: { internal: true, items: items() } }] });
  const shown = built.items.filter((it) => it.lane === 'todo').map((it) => [it.id, it.phase]);
  assert.deepEqual(shown, items().map((it, i) => [it.id, before[i] ?? 'new']).filter(([id]) => built.items.find((it) => it.id === id).lane === 'todo'), 'each keeps its word');
  assert.deepEqual(await list[0].run({ site: site('audit') }), [], 'run again, it finds nothing left to store');
});
