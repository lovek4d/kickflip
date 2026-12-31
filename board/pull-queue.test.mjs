// docs/adr/2026-12-21-0817-the-pull-takes-the-ready-task-readied-first-and-its-label-says-its-place.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { site, write, read, wave, onHome } from './board-fixture.mjs';
import { setItem } from './store.mjs';
import { buildBoard, launchesDue, pullOf } from './domain.mjs';
import { RANK } from './page-enums.mjs';

const at = (m) => `2026-12-20T10:${String(m).padStart(2, '0')}:00.000Z`;
const ready = (id, created, readied, more = {}) => ({ id, title: `feat: ${id}`, phase: 'ready', created: at(created), ready_at: at(readied), ...more });
const event = (kind, id, m) => ({ id: `${kind}-${id}-${m}`, ts: at(m), kind, data: { key: `w/${id}` } });
const built = (items, events = []) => buildBoard({ fromWaves: false, events, now: Date.parse(at(59)), files: [{ slug: 'w', itemFile: { internal: true, items } }] }).items;
const places = (items) => Object.fromEntries(items.filter((i) => i.queuePlace).map((i) => [i.id, `${i.queuePlace.n}/${i.queuePlace.of}`]));

test('the pull takes the task readied first, whenever each was made, and Todo keeps its oldest made order', () => {
  const items = built([ready('R1', 1, 20), ready('R2', 2, 10), ready('R3', 3, 5)]);
  assert.deepEqual(pullOf(items).queue, ['w/R3', 'w/R2', 'w/R1']);
  assert.deepEqual(items.map((i) => i.id), ['R1', 'R2', 'R3']);
  assert.deepEqual(places(items), { R1: '3/3', R2: '2/3', R3: '1/3' });
});

test('bumped tasks go before the rest, the one readied first ahead whichever was bumped first, in the pull and in the launches it makes', () => {
  const stored = [ready('R1', 1, 5), ready('R2', 2, 20), ready('R3', 3, 10)];
  const items = built(stored, [event('card-bump', 'R2', 30), event('card-bump', 'R3', 40)]);
  assert.deepEqual(pullOf(items).queue, ['w/R3', 'w/R2', 'w/R1']);
  assert.deepEqual(launchesDue(items).filter((d) => d.run === 'pull').map((d) => [d.key, d.rank, d.from]), [['w/R3', RANK.bumped, at(10)], ['w/R2', RANK.bumped, at(20)], ['w/R1', 0, at(5)]]);
  assert.deepEqual(places(items), { R1: '3/3', R2: '2/3', R3: '1/3' });
  assert.deepEqual(places(built(stored, [event('card-bump', 'R2', 30), event('card-unbump', 'R2', 31)])), { R1: '1/3', R2: '3/3', R3: '2/3' }, 'an unbump gives its place back');
});

test('a blocked task counts and goes last, bumped or not, by its ready time, and takes its place back once unblocked', () => {
  const block = { blocked_until: 'the release is out' };
  const events = [event('card-bump', 'R2', 30)];
  const items = built([ready('R1', 1, 5, block), ready('R2', 2, 10, block), ready('R3', 3, 20), ready('R4', 4, 30)], events);
  assert.deepEqual(places(items), { R1: '3/4', R2: '4/4', R3: '1/4', R4: '2/4' });
  assert.deepEqual(pullOf(items).queue, ['w/R3', 'w/R4']);
  assert.deepEqual(places(built([ready('R1', 1, 5), ready('R2', 2, 10), ready('R3', 3, 20), ready('R4', 4, 30)], events)), { R1: '2/4', R2: '1/4', R3: '3/4', R4: '4/4' });
});

test('only ready tasks in Todo have a place', () => {
  const items = built([ready('R1', 1, 5), { id: 'S1', title: 'Staged', phase: 'staging', staged_at: at(2) }, { id: 'P1', title: 'feat: built', lane: 'progress', ready_at: at(1) }, { id: 'D1', title: 'feat: done', lane: 'done', ready_at: at(1), closed_at: at(3) }]);
  assert.deepEqual(places(items), { R1: '1/1' });
});

test('a ready task reads its place, and just ready when it is the only one', () => {
  const context = vm.createContext({ location: { hostname: 'mac.ts.net', host: 'mac.ts.net:443' }, navigator: { onLine: true }, setTimeout, clearTimeout });
  for (const file of ['ui-icon-text.js', 'ui-requests.js', 'ui.js', 'ui-links.js', 'ui-enums.js', 'ui-progress-bar.js', 'ui-try.js', 'ui-card-actions.js', 'ui-cards.js']) vm.runInContext(fs.readFileSync(new URL(`./public/${file}`, import.meta.url), 'utf8'), context);
  const words = (items) => items.map((it) => /<span class="card-phase ph-success">([^<]+)<\/span>/.exec(context.BoardUI.workLines(it))[1]);
  assert.deepEqual(words(built([ready('R1', 1, 20), ready('R2', 2, 10, { blocked_until: 'the release is out' })])), ['ready 1/2', 'ready 2/2']);
  assert.deepEqual(words(built([ready('R1', 1, 20)])), ['ready']);
});

test('marking a ready task ready again keeps when it was readied, so it keeps its place', async (t) => {
  onHome(t);
  const file = site('audit', 'data', 'items.json');
  write(site('audit', 'data', 't1-notes.md'), 'Build it.\n');
  write(file, { ...wave(), items: [{ id: 'T1', title: 'feat: one', lane: 'todo', phase: 'ready', size: 'small', plan: 't1-notes.md', ready_at: at(5) }] });
  await setItem(site('audit'), 'audit/T1', { phase: 'ready', size: 'large' });
  const { size, ready_at } = read(file).items[0];
  assert.deepEqual([size, ready_at], ['large', at(5)]);
});
