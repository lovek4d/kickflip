import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MIGRATIONS } from './migrations.mjs';
import { prototypesOf } from './prototype-rounds.mjs';
import { at, lines, onHome, read, site, write } from './board-fixture.mjs';

const wave = (items) => write(at('waves', 'w', 'wave.json'), { title: 'W', items });
const items = () => read(at('waves', 'w', 'wave.json')).items;
const data = (...p) => site('orch', 'data', ...p);
const TS = '2026-12-18T10:00:00.000Z';

// [A run on any other PR of a task works in a worktree of its own](../docs/adr/2026-12-30-2352-a-run-on-any-other-pr-of-a-task-works-in-a-worktree-of-its-own.md)
test("what each task kept of its last fix run goes by the head it ran on, an archived task's too, and a second run changes nothing", async (t) => {
  onHome(t);
  const byHead = () => MIGRATIONS.find((m) => m.id === 'fixes-by-head').run({ site: site('orch') });
  const old = { ci_ran: { head: 'aaa', base: 'b1' }, ci_excused: { head: 'bbb', checks: ['lint'] } };
  wave([{ id: 'A1', title: 'fix: one', ...old }, { id: 'A2', title: 'fix: unread base', ci_ran: { head: 'aaa', base: null } }, { id: 'A3', title: 'fix: none' }]);
  write(data('fixes.json'), { 'w/A1': 'aaa:lint,unit: 2' });
  write(data('done-archive.json'), { cards: [{ key: 'w/A9', item: { id: 'A9', title: 'fix: done', lane: 'done', ...old } }] });
  const moved = { ci_ran: { aaa: 'b1' }, ci_excused: { bbb: ['lint'] } };
  assert.equal((await byHead()).length, 3);
  assert.deepEqual(items().map(({ ci_ran, ci_excused }) => ({ ci_ran, ci_excused })), [moved, { ci_ran: {}, ci_excused: undefined }, { ci_ran: undefined, ci_excused: undefined }]);
  assert.deepEqual(read(data('fixes.json')), { 'w/A1': { aaa: 'aaa:lint,unit: 2' } });
  assert.deepEqual(read(data('done-archive.json')).cards.map(({ item: { ci_ran, ci_excused } }) => ({ ci_ran, ci_excused })), [moved]);
  assert.deepEqual(await byHead(), []);
});

// [A prototype's versions work as a visual's do](../docs/adr/2026-12-31-0750-a-prototypes-versions-work-as-a-visuals-do.md)
test("a prototype's line that names the topic it follows names that page, so it draws as a version, and every other line stays as it was", async (t) => {
  onHome(t);
  wave([]);
  const replaces = () => MIGRATIONS.find((m) => m.id === 'prototype-replaces').run({ site: site('orch') });
  const file = data('threads', 'w__A1.jsonl');
  const shown = (topic, more = {}) => ({ ts: TS, who: 'claude', kind: 'prototype', text: 'The menu', link: `prototype-${topic}.html`, topic, ...more });
  const thread = [shown('menu'), shown('menu-2', { follows: 'menu' }), { ts: TS, who: 'love', text: 'See "follows"' }];
  write(file, thread.map((m) => `${JSON.stringify(m)}\n`).join(''));
  assert.deepEqual(await replaces(), ['w__A1.jsonl: stored the page each prototype replaces']);
  assert.deepEqual(lines(file), [thread[0], shown('menu-2', { replaces: 'prototype-menu.html' }), thread[2]]);
  assert.deepEqual(prototypesOf([], lines(file)).pages.map((p) => p.replaces), [undefined, 'prototype-menu.html']);
  assert.deepEqual(await replaces(), []);
});
