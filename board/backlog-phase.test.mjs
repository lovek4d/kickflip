// [A filed task waits in Backlog until the owner writes on it](../docs/adr/2026-12-21-0100-a-filed-task-waits-in-backlog-until-the-owner-writes-on-it.md)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { board, home, read, site, write } from './board-fixture.mjs';
import { buildBoard, PHASES, tapPlan } from './domain.mjs';
import { MIGRATIONS } from './migrations.mjs';
import { recordEvents } from './talked.mjs';
import { recordOwnerTap } from './cards.mjs';
import { planAgain } from './questions.mjs';
import { fileAsk } from './store.mjs';

const AT = '2026-12-21T10:00:00.000Z';
const dir = () => site('audit');
const file = () => site('audit', 'data', 'items.json');
const item = (id) => read(file()).items.find((it) => it.id === id);
const put = (...items) => write(file(), { ...read(file()), items: items.map((it) => ({ title: `feat: ${it.id}`, lane: 'todo', ...it })) });
const ask = (id, data = {}) => ({ id, ts: AT, kind: 'ask', data: { text: `Task ${id}`, ...data } });
const addEvents = (...events) => fs.appendFileSync(site('audit', 'data', 'events.jsonl'), events.map((e) => `${JSON.stringify(e)}\n`).join(''));
const run = async (...args) => { const r = await board(...args, '--site', 'audit'); assert.deepEqual([r.code, r.err], [0, '']); return r; };
const say = (key, data = {}) => recordEvents(dir(), [['item-message', { key, text: 'What about phones?', ...data }]], new Date(AT));
const triage = (id) => run('item', 'triage', `audit/${id}`, '--title', 'fix(board): the footer', '--phase', 'discussing', '--summary', 'The footer jumps.');
const asked = async (e) => { process.env.HOME = home; addEvents(e); return (await fileAsk(dir(), e.id)).split('/')[1]; };

test('Backlog is a Todo phase between triaging and discussing', () => {
  assert.deepEqual([...PHASES.todo].slice(0, 4),['new', 'triaging', 'backlog', 'discussing']);
});

test("a filed or sorted task waits in Backlog, the owner's own ask too, and answering it leaves it there", async () => {
  await run('item', 'add', 'audit/B1', '--parent', 'audit/A1', '--title', 'feat: one', '--phase', 'discussing', '--text', 'First message.', '--notes', 'What to build.');
  assert.equal(item('B1').phase, 'backlog');
  const id = await asked(ask('a1'));
  await triage(id);
  assert.deepEqual([item(id).phase, item(id).triaged.phase], ['backlog', 'backlog']);
  await run('reply', `audit/${id}`, '--text', 'It could fold away.');
  assert.deepEqual([item(id).phase, item(id).talked_at], ['backlog', undefined]);
});

test("the owner's words on a New ask, written before it is sorted, sort it into Discussing", async () => {
  const id = await asked(ask('a1'));
  await say(`audit/${id}`);
  assert.equal(item(id).phase, undefined, 'the orchestrator still sorts it');
  await run('inbox', 'read', `audit/${id}`);
  await triage(id);
  assert.equal(item(id).phase, 'discussing');
});

test("the owner's first message moves Backlog to Discussing and carries the wait that holds the phase", async () => {
  put({ id: 'B1', phase: 'backlog', triaged: { at: AT, phase: 'backlog' } }, { id: 'B2', phase: 'backlog' });
  await say('audit/B1');
  assert.deepEqual([item('B1').phase, item('B1').talked_at, item('B1').triaged.phase], ['discussing', AT, 'discussing']);
  assert.equal(item('B2').phase, 'backlog');
});

test("the owner's answer to a task's question moves it, as do their words from Slack; anyone else's and a tap leave it", async () => {
  put(...['B1', 'B2', 'B3'].map((id) => ({ id, phase: 'backlog' })));
  write(site('audit', 'data', 'owner.json'), { topics: [], items: [{ id: 'q1', topic: 'item:audit/B1', question: 'Which?' }] });
  await recordEvents(dir(), [['owner-answer', { id: 'q1', choice: 'A' }]]);
  await say('audit/B2', { slack: { link: 'https://x.slack.com/1' } });
  await say('audit/B3', { slack: { by: 'Maya', link: 'https://x.slack.com/2' } });
  await say('audit/B3', { github: { by: 'octocat', link: 'https://github.com/o/r/issues/1' } });
  await say('audit/B3', { who: 'claude' });
  await recordEvents(dir(), [['card-bump', { key: 'audit/B3' }], ['visual-request', { key: 'audit/B3' }]]);
  assert.deepEqual(['B1', 'B2', 'B3'].map((id) => item(id).phase), ['discussing', 'discussing', 'backlog']);
});

test('words on a task past Todo bring it back to Discussing, and leave the phase it is in', async () => {
  put({ id: 'B1', lane: 'progress', phase: 'building', todo_phase: 'backlog' });
  await say('audit/B1');
  assert.deepEqual([item('B1').phase, item('B1').todo_phase], ['building', 'discussing']);
});

test('a cancelled Start goes back to the phase it came from, its Start owed again', async () => {
  put({ id: 'B1', phase: 'staging', staged_at: AT }, { id: 'B2', phase: 'ready', ready_at: AT, talked_at: AT });
  process.env.HOME = home;
  for (const [id, phase] of [['B1', 'backlog'], ['B2', 'discussing']]) {
    await recordOwnerTap(dir(), 'card-cancel', { key: `audit/${id}` });
    assert.deepEqual([item(id).phase, item(id).waits_on_owner.on], [phase, 'implement']);
  }
});

test("a grill or prototype asked for or briefed on a Backlog task moves it to Discussing, where it stays; a reader's brief leaves it there", async () => {
  put({ id: 'B1', phase: 'backlog' }, { id: 'B2', phase: 'backlog' }, { id: 'B3', phase: 'backlog' });
  process.env.HOME = home;
  await planAgain(dir(), 'audit/B1', 'grill');
  const draft = `${home}/draft.md`;
  fs.writeFileSync(draft, 'What to cover.');
  await run('item', 'brief', 'audit/B2', '--kind', 'prototype', '--file', draft);
  await run('item', 'brief', 'audit/B3', '--kind', 'reader', '--file', draft);
  assert.deepEqual(['B1', 'B2', 'B3'].map((id) => [item(id).phase, Boolean(item(id).talked_at)]), [['discussing', true], ['discussing', true], ['backlog', false]]);
});

test('item set --phase discussing never puts a task the owner has said nothing on in Discussing', async () => {
  put({ id: 'B1', phase: 'staging', go_ahead: { by: 'tap', at: AT } }, { id: 'B2', phase: 'staging', go_ahead: { by: 'tap', at: AT }, talked_at: AT });
  for (const id of ['B1', 'B2']) await run('item', 'set', `audit/${id}`, '--phase', 'discussing');
  assert.deepEqual([item('B1').phase, item('B2').phase], ['backlog', 'discussing']);
});

test("a Backlog task offers its Start, and a tap drawn before the owner's words moved it still counts", () => {
  const build = (phase) => buildBoard({ now: Date.parse(AT), events: [], working: {}, files: [{ slug: 'w', agents: {}, itemFile: { items: [
    { id: 'B1', title: 'feat: one', lane: 'todo', phase, waits_on_owner: { on: 'implement', at: AT } }] } }] }).items[0];
  const [before, after] = [build('backlog'), build('discussing')];
  assert.deepEqual([before.phase, before.action?.kind], ['backlog', 'implement']);
  assert.ok(Array.isArray(tapPlan(after, 'card-done', { key: 'w/B1', version: before.version })));
});

test('the migration moves each task the owner has said nothing on to Backlog, once', async () => {
  put({ id: 'M1', phase: 'discussing', from_ask: 'a1', triaged: { at: AT, phase: 'discussing' } }, { id: 'M2', phase: 'discussing' }, { id: 'M3', phase: 'discussing' },
    { id: 'M4', phase: 'discussing' }, { id: 'M5', phase: 'staging' }, { id: 'M6', lane: 'progress', phase: 'building', todo_phase: 'discussing' }, { id: 'M7', phase: 'discussing' });
  const event = (id, kind, data) => ({ id, ts: AT, kind, data });
  addEvents(ask('a1'), event('e2', 'item-message', { key: 'audit/M2', text: 'And phones?' }), event('e3', 'owner-answer', { id: 'q3', choice: 'A' }), event('e5', 'item-message', { key: 'audit/M5', text: 'Yes' }),
    event('e7', 'card-bump', { key: 'audit/M7' }));
  write(site('audit', 'data', 'owner.json'), { topics: [], items: [{ id: 'q3', topic: 'item:audit/M3', question: 'Which?' }] });
  // M4's planner finished a round, which wrote this line.
  fs.mkdirSync(site('audit', 'data', 'threads'), { recursive: true });
  fs.writeFileSync(site('audit', 'data', 'threads', 'audit__M4.jsonl'), `${JSON.stringify({ ts: AT, who: 'claude', command: 'discussing', text: 'Marked as discussing' })}\n`);
  const migrate = () => MIGRATIONS.find((m) => m.id === 'backlog').run({ site: dir() });
  assert.deepEqual(await migrate(), ['items.json: M1, M6, M7 to Backlog']);
  assert.deepEqual(read(file()).items.map((it) => [it.id, it.phase, Boolean(it.talked_at)]), [
    ['M1', 'backlog', false], ['M2', 'discussing', true], ['M3', 'discussing', true], ['M4', 'discussing', true], ['M5', 'staging', true], ['M6', 'building', false], ['M7', 'backlog', false]]);
  assert.deepEqual([item('M1').triaged.phase, item('M6').todo_phase], ['backlog', 'backlog']);
  assert.deepEqual(await migrate(), []);
});
