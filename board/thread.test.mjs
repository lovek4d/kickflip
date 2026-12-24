// [A task's thread is one module that knows no lane](../docs/adr/2026-12-24-2230-a-tasks-thread-is-one-module-that-knows-no-lane.md)
import { home } from '../shared/scratch-home.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { logsDir } from '../shared/run-log.mjs';
import { tempDir } from '../shared/temp-dir.mjs';
import { placeIn } from './cards.mjs';
import { orchestratorWaits, buildBoard } from './domain.mjs';
import { overduePrototypes } from './prototype-waits.mjs';
import { outsideData, readSnapshot, storedThread, storedThreads } from './snapshot.mjs';

const at = (minute) => new Date(Date.parse('2026-12-20T10:00:00.000Z') + minute * 60000).toISOString();
const write = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value)); };
const lined = (entries) => entries.map((e) => `${JSON.stringify(e)}\n`).join('');

test('the thread module reaches nothing that works a lane out', () => {
  const seen = new Set();
  const walk = (file) => {
    if (seen.has(file)) return;
    seen.add(file);
    const source = fs.readFileSync(file, 'utf8');
    for (const [, from] of source.matchAll(/^(?:import|export)\s[^;]*?from '(\.[^']+)'/gm)) walk(path.resolve(path.dirname(file), from));
  };
  walk(fileURLToPath(new URL('./thread.mjs', import.meta.url)));
  assert.ok([...seen].some((f) => f.endsWith('/resumed-rows.mjs')), 'the walk follows imports');
  assert.deepEqual([...seen].map((f) => path.basename(f)).filter((f) => ['domain.mjs', 'lane-of.mjs', 'cards.mjs', 'snapshot.mjs'].includes(f)), []);
});

// Task A1's whole history: asked, sorted, grilled, answered, built with subagents and judgment calls, built again and
// landed, with the owner's messages between and an ask folded in.
const agentLog = (at0) => lined([
  { type: 'system', subtype: 'task_started', task_id: 'a1', tool_use_id: 'toolu_a', description: 'State pass', task_type: 'local_agent', written_at: at0 },
  { type: 'system', subtype: 'task_notification', tool_use_id: 'toolu_a', status: 'completed', usage: { total_tokens: 10, tool_uses: 1, duration_ms: 5 }, written_at: at0 },
]);
/** @type {Record<string, any>} */
const RECORDS = {
  [`A1@past-${Date.parse(at(10))}`]: { kind: 'grill', label: 'Grill', started: at(10), done: at(12) },
  [`A1@past-${Date.parse(at(20))}`]: { kind: 'claude', label: 'Builder', started: at(20), done: at(30), summary: 'A first pass.', calls: [{ at: at(29), text: 'Kept the old name' }], verified: { at: at(31) }, session: { log: 'builder-A1-1.log' } },
  A1: { kind: 'claude', label: 'Builder', started: at(40), done: at(50), summary: 'The badge is round.', calls: [], session: { log: 'builder-A1-2.log' } },
  'A1@lander': { kind: 'claude', label: 'Lander', started: at(52), done: at(55), calls: [] },
};
const LINES = [
  { ts: at(6), who: 'claude', text: 'On it.' },
  { ts: at(11), who: 'claude', kind: 'hub', line: 'questions-added', text: '1 question added', link: 'questions.html#q1', questions: ['q1'] },
  { ts: at(21), who: 'claude', kind: 'status', text: 'Reading the page', phase: 'reading', run: at(20) },
  { ts: at(41), who: 'claude', kind: 'status', text: 'Building it round', phase: 'building', run: at(40) },
  { ts: at(45), who: 'claude', text: 'It will be round.' },
];
/** @type {any[]} */
const EVENTS = [
  { id: 'ask1', ts: at(1), kind: 'ask', data: { text: 'Make a badge' } },
  { id: 'ask2', ts: at(3), kind: 'ask', data: { text: 'And make it blue' } },
  { id: 'ans1', ts: at(14), kind: 'owner-answer', data: { id: 'q1', choice: 'a', label: 'Round' } },
  { id: 'msg1', ts: at(42), kind: 'item-message', data: { key: 't/A1', text: 'Round, please' } },
  { id: 'msg2', ts: at(48), kind: 'item-message', data: { key: 't/A1', text: 'Is it blue?' } },
];
const QUESTION = { id: 'q1', topic: 'item:t/A1', question: 'Which shape?', options: [{ id: 'a', label: 'Round' }], asked_at: at(11), resolved: 'Round', resolved_at: at(15) };
const TASK = { id: 'A1', title: 'A badge', created: at(1), from_ask: 'ask1', sorted_at: at(5) };
// The task as it is stored in each place it can be.
const STORED = {
  todo: { ...TASK, lane: 'todo', phase: 'discussing' },
  progress: { ...TASK, lane: 'progress', lane_at: at(16), phase: 'reading', todo_phase: 'ready' },
  review: { ...TASK, lane: 'review', lane_at: at(56), todo_phase: 'ready' },
  done: { ...TASK, lane: 'done', lane_at: at(60), phase: 'merged', todo_phase: 'ready', closed_at: at(60) },
  reopened: { ...TASK, lane: 'review', lane_at: at(70), todo_phase: 'ready', closed_at: at(60), reopened_at: at(70) },
};

// A board site with one item file, and the task's history on it.
function siteWith(items, { records = RECORDS, lines = LINES, events = EVENTS, questions = [QUESTION], archived = [], links = { ask2: 't/A1' } } = {}) {
  const site = tempDir('thread-');
  const data = (...names) => path.join(site, 'data', ...names);
  write(path.join(site, 'board.json'), { title: 'T', items: 'data/items.json', slug: 't' });
  write(data('items.json'), { title: 'T', items });
  write(data('owner.json'), { topics: [], items: questions });
  write(data('events.jsonl'), lined(events));
  write(data('threads', 't__A1.jsonl'), lined(lines));
  write(data('threads', 'ask__ask2.jsonl'), '');
  write(data('ask-links.json'), { links });
  write(data('delivered.json'), { since: at(0), events: { ask1: at(2), ask2: at(4), ans1: at(15), msg1: at(43), msg2: at(49) } });
  write(data('messages.json'), { since: at(0), messages: { msg2: { read: at(49), taken: null, answered: null } } });
  for (const [name, record] of Object.entries(records)) write(data('agents', `${name}.json`), record);
  if (archived.length) write(data('done-archive.json'), { cards: archived });
  return site;
}
for (const [log, from] of [['builder-A1-1.log', at(22)], ['builder-A1-2.log', at(43)]]) write(path.join(logsDir(home), log), agentLog(from));

const builtOf = async (site) => buildBoard({ ...await readSnapshot(site, await outsideData(site), { subagents: true }), now: Date.parse(at(200)) });
const threadIn = async (item, more) => (await builtOf(siteWith([item], more))).threadViews['t/A1'];
const archivedThread = (item, more = {}) => storedThread(siteWith([], { ...more, archived: [{ key: 't/A1', file: 't', archived_at: at(90), closed_at: item.closed_at, item, questions: more.questions ?? [QUESTION], asks: [] }], questions: [] }), 't/A1', { subagents: true });
// A thread without where its messages and runs stand, which a close may end.
const MARKS = ['state', 'since', 'running', 'waiting'];
const unmarked = (thread) => thread.map((m) => ({ ...Object.fromEntries(Object.entries(m).filter(([k]) => !MARKS.includes(k))),
  ...(m.answers ? { answers: m.answers.map(({ state: _, ...a }) => a) } : {}) }));

test("a task's thread is the same whole thread in every lane, reopened and archived", async () => {
  const done = await threadIn(STORED.done);
  // What the history holds is in it, so the threads compared below aren't alike for being empty.
  assert.deepEqual(done.filter((m) => m.kind === 'agent').map((m) => m.ts), [10, 12, 20, 30, 40, 50, 52, 55].map(at), 'each run starting and finishing');
  assert.deepEqual(done.filter((m) => m.subagents).map((m) => m.subagents.count), [1, 1]);
  assert.deepEqual(done.filter((m) => m.kind === 'calls').map((m) => m.calls), [['Kept the old name']]);
  assert.deepEqual(done.filter((m) => m.kind === 'builder-summary').map((m) => m.text), ['A first pass.', 'The badge is round.']);
  assert.deepEqual(done.filter((m) => m.who === 'love').map((m) => m.eventId), ['ask1', 'ask2', 'ans1', 'msg1', 'msg2']);
  const whole = unmarked(done);
  for (const [place, item] of Object.entries(STORED)) assert.deepEqual(unmarked(await threadIn(item)), whole, place);
  assert.deepEqual(unmarked(await archivedThread(STORED.done)), whole, 'archived');
});

test("closing adds only its own lines to the thread, and a Done task's thread shows nothing running or waiting on its runs", async () => {
  const before = await threadIn(STORED.review);
  const moved = { ts: at(60), who: 'claude', kind: 'move', text: 'Landed' };
  const after = await threadIn(STORED.done, { lines: [...LINES, moved] });
  assert.deepEqual(unmarked(after).filter((m) => m.kind !== 'move'), unmarked(before));
  assert.equal(after.filter((m) => m.kind === 'move').length, 1);

  // A planner whose end nobody answered, and a run the close cut off.
  const open = { 'A1@reader': { kind: 'reader', label: 'Reader', started: at(56), done: at(57) }, 'A1@skill': { kind: 'skill', label: 'Skill', started: at(58), brief: { skill: 'review' } } };
  const inReview = await threadIn(STORED.review, { records: { ...RECORDS, ...open } });
  assert.deepEqual([inReview.some((m) => m.running), inReview.some((m) => m.waiting)], [true, true]);
  for (const thread of [await threadIn(STORED.done, { records: { ...RECORDS, ...open } }), await archivedThread(STORED.done, { records: { ...RECORDS, ...open } })]) {
    assert.deepEqual(thread.filter((m) => m.running || (m.kind === 'agent' && m.waiting)), []);
  }
});

test('a Done task reads as one with no run open, its agents only in its thread', async () => {
  const open = { 'A1@skill': { kind: 'skill', label: 'Skill', started: at(58), brief: { skill: 'review' } } };
  const [built, none] = [await builtOf(siteWith([STORED.done], { records: { ...RECORDS, ...open } })), await builtOf(siteWith([STORED.done], { records: {} }))];
  const [card, bare] = [built, none].map((b) => b.items.find((i) => i.key === 't/A1'));
  assert.deepEqual([card.lane, card.builder, card.agents], ['done', null, []]);
  assert.deepEqual(card, bare, 'as a task with no records reads');
  assert.ok(built.threadViews['t/A1'].some((m) => m.kind === 'agent'));
});

test('a landed task with an owner step keeps its agents, and its finished planners are not under way', async () => {
  const requests = [{ id: 'proto', ts: at(8), kind: 'prototype-request', data: { key: 't/A1', text: '' } }, { id: 'grill', ts: at(9), kind: 'grill-more', data: { key: 't/A1', text: '' } }];
  const prototype = { [`A1@past-${Date.parse(at(8.5))}`]: { kind: 'prototype', label: 'Prototype', started: at(8.5), done: at(9) } };
  const built = await builtOf(siteWith([{ ...STORED.done, owner_step: 'Tap it on the phone', landed_sha: 'a'.repeat(40) }], { events: [...EVENTS, ...requests], records: { ...RECORDS, ...prototype } }));
  const [card] = built.items.filter((i) => i.key === 't/A1');
  assert.deepEqual([card.storedLane, card.lane, card.prototyping, card.grilling], ['done', 'review', false, false]);
  assert.deepEqual(card.agents.map((a) => a.name), ['main', 'lander']);
  assert.ok(built.threadViews['t/A1'].some((m) => m.kind === 'agent'));
  assert.deepEqual(overduePrototypes(built, requests, Date.parse(at(200))), []);
  assert.deepEqual(orchestratorWaits(built).filter((w) => w.key === 't/A1' && /prototype|grill/.test(w.kind)), []);
});

test('an ask gone from the events log keeps its lines in the thread, on the board and archived', async () => {
  const more = { events: EVENTS.filter((e) => e.id !== 'ask1'), lines: LINES };
  const write1 = (site) => { write(path.join(site, 'data', 'threads', 'ask__ask1.jsonl'), lined([{ ts: at(2), who: 'claude', text: 'Filed.' }])); return site; };
  const live = (await builtOf(write1(siteWith([STORED.done], more)))).threadViews['t/A1'];
  const archived = await storedThread(write1(siteWith([], { ...more, questions: [], archived: [{ key: 't/A1', file: 't', archived_at: at(90), closed_at: at(60), item: STORED.done, questions: [QUESTION], asks: [] }] })), 't/A1', { subagents: true });
  assert.ok(live.some((m) => m.text === 'Filed.'));
  assert.deepEqual(archived, live);
});

// The threads a command or the Linear mirror reads, several from one read, against the board's own.
test("threads read without building the board are the board's, each with its own events, replies and names", async () => {
  const other = { id: 'B1', title: 'Another', created: at(5), from_ask: 'ask3', sorted_at: at(5), lane: 'progress', lane_at: at(20), phase: 'reading' };
  const site = siteWith([STORED.review, other], { archived: [{ key: 't/OLD', file: 't', archived_at: at(90), closed_at: at(60), item: { id: 'OLD', title: 'Old', ticket: 'GH-7', lane: 'done', closed_at: at(60) }, questions: [], asks: [] }],
    events: [...EVENTS, { id: 'ask3', ts: at(4), kind: 'ask', data: { text: 'Another', asked: { by: 'builder', key: 't/A1' } } }, { id: 'edit', ts: at(4.5), kind: 'ask-edited', data: { id: 'ask3', text: 'Another one' } },
      { id: 'msg3', ts: at(21), kind: 'item-message', data: { key: 't/B1', text: 'And this?' } }] });
  write(path.join(site, 'data', 'replies', 'msg1.md'), 'It is.');
  write(path.join(site, 'data', 'replies', 'msg3.md'), 'That too.');
  write(path.join(site, 'data', 'threads', 't__B1.jsonl'), lined([{ ts: at(22), who: 'claude', command: 'related', card: 't/OLD', text: 'Related to' }]));
  const keys = ['t/A1', 't/B1', 'ask:ask1'];
  const [threads, { threadViews }] = [await storedThreads(site, keys, { subagents: true }), await builtOf(site)];
  assert.deepEqual([...threads.keys()], keys);
  for (const key of ['t/A1', 't/B1']) assert.deepEqual(threads.get(key), threadViews[key], key);
  const b = threads.get('t/B1');
  assert.deepEqual(b.filter((m) => m.eventId).map((m) => [m.text, m.reply?.md]), [['Another one', undefined], ['And this?', 'That too.']]);
  assert.equal(b.find((m) => m.card === 't/OLD').ref, (await builtOf(site)).threadViews['t/B1'].find((m) => m.card === 't/OLD').ref);
  assert.deepEqual(threads.get('ask:ask1').filter((m) => m.kind === 'ask-link').map((m) => m.card), ['t/A1']);
});

// A task filed held from an agent's ask has no phase; its leaving Todo is what sorts it.
test("an agent's ask stops waiting once its task leaves Todo, whether or not it had a phase there", async () => {
  const events = [{ id: 'unread', ts: at(1), kind: 'ask', data: { text: 'Make a badge', asked: { by: 'builder', key: 't/B1' } } }];
  const filed = { id: 'A1', title: 'A badge', created: at(1), from_ask: 'unread', lane: 'todo', filed_held: true };
  const askState = async (item) => (await threadIn(item, { events, records: {}, lines: [], links: {}, questions: [] })).find((m) => m.eventId === 'unread').state;
  assert.equal(await askState(filed), 'waiting');
  for (const phase of [undefined, 'triaging']) for (const lane of ['progress', 'review']) {
    const item = { ...filed, ...(phase && { phase }) };
    placeIn(item, lane, at(10));
    assert.equal(await askState(item), 'answered', `${phase} to ${lane}`);
  }
});

test("a Done task's record is read again only once its file changes", async () => {
  const site = siteWith([STORED.done]);
  const file = path.join(site, 'data', 'agents', 'A1.json');
  const recordOf = async () => (await readSnapshot(site, await outsideData(site))).files[0].agents.A1.main;
  const first = await recordOf();
  assert.equal(await recordOf(), first, 'the same record while the file stands');
  const summary = async () => (await builtOf(site)).threadViews['t/A1'].filter((m) => m.kind === 'builder-summary').at(-1).text;
  assert.equal(await summary(), 'The badge is round.');
  write(file, { ...RECORDS.A1, summary: 'The badge is round and blue.' });
  assert.equal(await summary(), 'The badge is round and blue.');
  fs.rmSync(file);
  assert.equal(await summary(), 'A first pass.');
});
