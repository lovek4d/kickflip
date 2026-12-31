// [A task's state is stored where its sentence is written](../docs/adr/2026-12-20-1636-a-tasks-state-is-stored-where-its-sentence-is-written.md)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { atOnce } from '../shared/test-helpers.mjs';
import { archiveCards } from './cards.mjs';
import { MIGRATIONS } from './migrations.mjs';
import { prototypesOf } from './prototype-rounds.mjs';
import { at, lines, onHome, read, site, write } from './board-fixture.mjs';

const migrate = () => MIGRATIONS.find((m) => m.id === 'stored-state').run({ site: site('orch') });
const wave = (items) => write(at('waves', 'w', 'wave.json'), { title: 'W', items });
const items = () => read(at('waves', 'w', 'wave.json')).items;
const data = (...p) => site('orch', 'data', ...p);
const TS = '2026-12-18T10:00:00.000Z';

test("each task gets its title's type and, for the hub's own, which onboarding task it is, and a second run changes nothing", async (t) => {
  onHome(t);
  const titles = {
    'feat(board): one': ['feat', undefined], 'ask(board): why?': ['ask', undefined], 'Fix the header': [undefined, undefined],
    'chore(kickflip): test script for App': ['chore', 'test'], "chore(kickflip): add the repo's .kickflip/release script": ['chore', 'release'],
    'chore(kickflip): pick the build target for App': ['chore', 'target'], 'chore(repo): write the first ADR': ['chore', 'docs'],
  };
  wave([...Object.keys(titles).map((title, i) => ({ id: `A${i}`, title })), { id: 'kept', title: 'fix: x', type: 'chore' }]);
  assert.deepEqual(await migrate(), ['wave.json: stored what each title said']);
  assert.deepEqual(items().map((it) => [it.type, it.onboarding]), [...Object.values(titles), ['chore', undefined]]);
  const after = items();
  assert.deepEqual(await migrate(), []);
  assert.deepEqual(items(), after);
});

test('every onboarding task is marked to get no ticket, and a second run changes nothing', async (t) => {
  onHome(t);
  const mark = () => MIGRATIONS.find((m) => m.id === 'no-ticket').run({ site: site('orch') });
  wave([{ id: 'A1', title: 'chore: a', onboarding: 'test' }, { id: 'A2', title: 'chore: b', onboarding: 'docs', lane: 'done' }, { id: 'A3', title: 'feat: c' }]);
  assert.deepEqual(await mark(), ['wave.json: stored which tasks get no ticket']);
  assert.deepEqual(items().map((it) => it.no_ticket), [true, true, undefined]);
  assert.deepEqual(await mark(), []);
});

test("a builder's calls get their kind, and a not-caused one the failing checks it names", async (t) => {
  onHome(t);
  wave([{ id: 'A1', title: 'fix: one', type: 'fix', fix_run: { pr: 7, fix: 'a:unit', failing: ['unit', 'unit (1/2)', 'lint'], at: TS } }]);
  const call = (text) => ({ at: TS, text });
  const file = at('waves', 'w', 'agents', 'A1@fix.json');
  write(file, { started: TS, calls: [call('Question: keep it?'), call('Not caused by this change: unit (1/2), a flake'), call('Not caused by this change: a slow host'), call('Kept the sheet')] });
  assert.deepEqual(await migrate(), ['A1@fix.json: stored what each call said']);
  assert.deepEqual(read(file).calls.map((c) => [c.kind, c.checks]), [['question', undefined], ['not-caused', ['unit (1/2)']], [undefined, undefined], [undefined, undefined]]);
  assert.deepEqual(await migrate(), []);
});

test('each question gets how it was resolved and the task its finding was filed as, on the board and in the archive', async (t) => {
  onHome(t);
  wave([{ id: 'T-1', title: 'chore: audit', type: 'chore' }, { id: 'T-2', title: 'refactor: split', type: 'refactor', parent: 'w/T-1' }]);
  const q = (id, resolved) => ({ id, topic: 'item:w/T-1', question: `${id}?`, resolved, resolved_at: TS });
  const asked = [q('sent', 'Answered'), q('skipped', 'Skipped: you tapped Implement'), q('filed', 'Filed as T-2.'), q('gone', 'Filed as T-9.'), q('own', 'Going with A')];
  const stored = [['sent', undefined], ['implement', undefined], [undefined, 'w/T-2'], [undefined, undefined], [undefined, undefined]];
  write(data('owner.json'), { topics: [], items: asked });
  write(data('done-archive.json'), { cards: [{ slug: 'w', item: { id: 'T-0', title: 'fix: old' }, questions: asked }] });
  await migrate();
  const as = (questions) => questions.map((x) => [x.resolved_as, x.filed]);
  assert.deepEqual(as(read(data('owner.json')).items), stored);
  const [archived] = read(data('done-archive.json')).cards;
  assert.deepEqual([archived.item.type, as(archived.questions)], ['fix', stored]);
  assert.deepEqual(await migrate(), []);
});

test('the migration and a task archived at once both stay in the archive', async (t) => {
  onHome(t);
  wave([{ id: 'T-1', title: 'fix: one', type: 'fix', lane: 'done' }]);
  write(data('done-archive.json'), { cards: [{ key: 'w/T-0', file: 'w', closed_at: TS, item: { id: 'T-0', title: 'fix: old' }, questions: [] }] });
  await atOnce(site('orch', 'done-archive'), [migrate, () => archiveCards(site('orch'), [{ key: 'w/T-1', closed_at: TS }])]);
  assert.deepEqual(read(data('done-archive.json')).cards.map((c) => [c.item.id, c.item.type]).sort(), [['T-0', 'fix'], ['T-1', 'fix']]);
});

test("a file that can't be read fails the migration, so it runs again at the next start", async (t) => {
  onHome(t);
  wave([]);
  const file = data('done-archive.json');
  write(file, { cards: [{ key: 'w/T-0', file: 'w', item: { id: 'T-0', title: 'fix: old' }, questions: [] }] });
  fs.chmodSync(file, 0o000);
  try { await assert.rejects(migrate(), { code: 'EACCES' }); } finally { fs.chmodSync(file, 0o644); }
});

// [An agent names the owner's message by its event id](../docs/adr/2026-12-20-2140-an-agent-names-the-owners-message-by-its-event-id.md)
test("an ask to look again gets its PR, approver and head stored, one that has them keeps them, and a message that reads like one gets none", async (t) => {
  onHome(t);
  wave([]);
  const rereviews = () => MIGRATIONS.find((m) => m.id === 'rereview-asks').run({ site: site('orch') });
  const file = data('threads', 'w__A1.jsonl');
  const text = 'Asked bea to look again at PR {ref1} at bbb2222';
  const refs = [{ type: 'pr', project: 'o/r', id: 53 }];
  const asked = { ts: TS, who: 'claude', kind: 'hub', line: 'rereview-asked', text, refs };
  const rereview = { repo: 'o/r', pr: 53, who: 'bea', head: 'bbb2222' };
  const thread = [asked, { ...asked, rereview: { ...rereview, head: 'bbb2222ccc' } }, { ts: TS, who: 'claude', text, refs, link: '"rereview-asked"' }];
  write(file, thread.map((m) => `${JSON.stringify(m)}\n`).join(''));
  assert.deepEqual(await rereviews(), ['w__A1.jsonl: stored each ask to look again']);
  assert.deepEqual(lines(file), [{ ...asked, rereview }, ...thread.slice(1)]);
  assert.deepEqual(await rereviews(), []);
});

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

test("a triage's own thread line is marked, and the owner's, a status line and every other line stay as they were", async (t) => {
  onHome(t);
  wave([]);
  const file = data('threads', 'w__A1.jsonl');
  const thread = [
    { ts: TS, who: 'claude', text: 'Triaged: folded in T-3 "One"' }, { ts: TS, who: 'love', text: 'Triaged: mine' },
    { ts: TS, who: 'claude', kind: 'status', text: 'Triaged: a status' }, { ts: TS, who: 'claude', text: 'It was Triaged: before' },
  ];
  write(file, thread.map((m) => `${JSON.stringify(m)}\n`).join(''));
  assert.deepEqual(await migrate(), ["w__A1.jsonl: marked the triage's lines"]);
  assert.deepEqual(lines(file), [{ ...thread[0], triaged: true }, ...thread.slice(1)]);
  assert.ok(fs.readFileSync(file, 'utf8').endsWith('}\n'));
  assert.deepEqual(await migrate(), []);
});
