// docs/adr/2026-11-12-0500-a-new-task-is-a-conversation.md: a Discuss task gets a reply, not a grill. The card stays in
// Todo reading discussing, whose turn it is shows on it, and grill, prototype, visual and Start lead out of it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { buildBoard, PHASES } from './domain.mjs';
import { board, home, site, read, write, lines, unmarked } from './board-fixture.mjs';
import { startBeside } from './planner-runs.mjs';
import { eventLog } from '../shared/test-helpers.mjs';

const ask = { id: 'a1', ts: '2026-11-09T10:00:00Z', kind: 'ask', data: { text: 'Rethink the footer' } };
function built({ item = {}, events = [], threads = {} } = {}) {
  return buildBoard({
    now: Date.parse('2026-11-09T12:00:00Z'), threads,
    files: [{ slug: 'hub', agents: {}, itemFile: { items: [{ id: 'T-1', title: 'Rethink the footer', created: '2026-11-09T10:00:01Z', lane: 'todo', from_ask: 'a1', ...item }] } }],
    prs: {}, owner: {}, events: [ask, ...events],
  });
}
const card = (b) => b.items.find((i) => i.key === 'hub/T-1');
const reply = { ts: '2026-11-09T10:05:00Z', who: 'claude', text: 'Here is what I understand…' };

test("discussing is Todo's phase after new, triaging and backlog, before staging", async () => {
  assert.deepEqual([...PHASES.todo], ['new', 'triaging', 'backlog', 'discussing', 'staging', 'ready']);
});

test("a discussing card stays in Todo, never goes to In Review, and reads the owner's turn after the orchestrator's reply", async () => {
  const b = built({ item: { phase: 'discussing' }, threads: { 'hub/T-1': [reply] } });
  const c = card(b);
  // docs/adr/2026-12-23-0900-one-table-says-which-waits-and-events-wake-the-orchestrator.md: with no Start mark or
  // question after the reply, it owes nobody anything, so it opens no wait.
  assert.deepEqual([c.lane, c.phase, Boolean(c.isNew), c.action, c.waits], ['todo', 'discussing', false, null, []]);
});

test("an owner's message on a discussing card makes it the orchestrator's turn, and waits on the orchestrator", async () => {
  const said = { id: 'm1', ts: '2026-11-09T10:10:00Z', kind: 'item-message', data: { key: 'hub/T-1', text: 'And on mobile?' } };
  const c = card(built({ item: { phase: 'discussing' }, threads: { 'hub/T-1': [reply] }, events: [said] }));
  assert.deepEqual([c.lane, c.waits[0]?.kind], ['todo', 'reply']);
  const answered = { ...reply, ts: '2026-11-09T10:12:00Z', text: 'On mobile it stacks.' };
  assert.deepEqual(card(built({ item: { phase: 'discussing' }, threads: { 'hub/T-1': [reply, answered] }, events: [said] })).waits, []);
});

// docs/adr/2026-11-15-0730-a-new-task-is-triaged-in-one-command-before-it-is-investigated.md
test("a New task's intake wait says to triage it first into discussing, linking a ticket it names, then to discuss it by reply", async () => {
  const next = card(built()).waits[0].next;
  assert.match(next, /^Triage the new task first/);
  assert.match(next, /item triage hub\/T-1 .*--phase discussing --summary/);
  assert.match(next, /--ticket/);
  assert.match(next, /reply hub\/T-1/);
  // docs/adr/2026-11-17-0543-a-quick-ask-is-triaged-into-staging.md: only staging goes ready.
  assert.doesNotMatch(next, /--phase ready/);
});

// The CLI, on the audit board (data/items.json).
const audit = (...p) => site('audit', ...p);
const auditEvents = (...events) => fs.appendFileSync(audit('data', 'events.jsonl'), events.map((e) => JSON.stringify(e) + '\n').join(''));
const t1 = () => read(audit('data', 'items.json')).items.find((i) => i.id === 'T-1');
async function store() {
  process.env.HOME = home;
  return import('./store.mjs');
}
// docs/adr/2026-11-16-0900-a-card-in-new-takes-no-writes-until-it-is-triaged.md: a New card is sorted by item triage.
const triage = (key) => board('item', 'triage', key, '--title', 'fix(board): the footer', '--phase', 'discussing', '--site', 'audit');

test('reply on a triaged card is a message in its thread, the card in Backlog until the owner writes; a later reply goes on with it', async () => {
  auditEvents(ask);
  const s = await store();
  await s.fileAsk(audit(), 'a1');
  await triage('audit/T-1');
  const r =await board('reply', 'audit/T-1', '--text', 'The footer could fold into the sidebar.', '--title', 'feat: footer rethink', '--site', 'audit');
  assert.deepEqual([r.code, r.err], [0, '']);
  assert.deepEqual([t1().phase, t1().lane, t1().title], ['backlog', 'todo', 'feat: footer rethink']);
  const again = await board('reply', 'audit/T-1', '--text', 'Or stay as it is on desktop.', '--site', 'audit');
  assert.deepEqual([again.code, again.err], [0, '']);
  assert.deepEqual(lines(audit('data', 'threads', 'audit__T-1.jsonl')).filter((m) => !m.kind).map((m) => m.text), ['The footer could fold into the sidebar.', 'Or stay as it is on desktop.']);
  await s.stageImplement(audit(), 'audit/T-1', { text: '' }, 'tap');
  await board('item', 'thread', 'audit/T-1', '--site', 'audit');
  assert.match((await board('reply', 'audit/T-1', '--text', 'x', '--site', 'audit')).err, /sorted \(staging\)/);
});

// [A task's agents say who it is with, and no phase does](../docs/adr/2026-12-30-1922-a-tasks-agents-say-who-it-is-with-and-no-phase-does.md)
test("item triage --phase discussing files a card in Backlog, and only its brief written for a round takes it to Discussing, owing no second one", async () => {
  auditEvents(ask);
  const s = await store();
  await s.fileAsk(audit(), 'a1');
  const r = await triage('audit/T-1');
  assert.deepEqual([r.code, r.err], [0, '']);
  assert.deepEqual([t1().phase, t1().briefs], ['backlog', undefined]);
  const draft = path.join(home, 'brief.md');
  fs.writeFileSync(draft, 'Two layouts.');
  const written = () => t1().briefs.map((b) => [b.kind, Boolean(b.brief)]);
  const run = async (...args) => { const did = await board('item', ...args, '--site', 'audit'); assert.deepEqual([did.code, did.err], [0, '']); };
  await run('brief', 'audit/T-1', '--kind', 'prototype', '--file', draft);
  assert.deepEqual([t1().phase, written()], ['discussing', [['prototype', true]]]);
  await run('set', 'audit/T-1', '--phase', 'discussing');
  assert.deepEqual([t1().phase, written()], ['discussing', [['prototype', true]]], 'it stays so, and owes no second brief');
});

test("the owner's tap beside a brief already written owes a brief of its own", async () => {
  auditEvents(ask);
  const s = await store();
  await s.fileAsk(audit(), 'a1');
  await triage('audit/T-1');
  const draft = path.join(home, 'brief.md');
  fs.writeFileSync(draft, 'Two layouts.');
  assert.equal((await board('item', 'brief', 'audit/T-1', '--kind', 'prototype', '--file', draft, '--site', 'audit')).code, 0);
  await s.planAgain(audit(), 'audit/T-1', 'prototype', { text: 'A third one' });
  assert.deepEqual(t1().briefs.map((b) => [b.kind, Boolean(b.brief), b.tap]), [['prototype', true, undefined], ['prototype', false, true]]);
});

test('item add --phase discussing files a card in Backlog; ready still comes only from staging', async () => {
  await store();
  const r = await board('item', 'add', 'audit/D1', '--parent', 'audit/A1', '--title', 'feat: talk it through', '--phase', 'discussing', '--text', 'First message.', '--site', 'audit');
  assert.deepEqual([r.code, r.err], [0, '']);
  assert.equal(read(audit('data', 'items.json')).items.find((i) => i.id === 'D1').phase, 'backlog');
  write(audit('data', 'D1.md'), '# D1\n');
  assert.match((await board('item', 'set', 'audit/D1', '--phase', 'ready', '--size', 'small', '--site', 'audit')).err, /reads backlog, not staging/);
});

// docs/adr/2026-11-12-0600-every-planner-launches-from-the-orchestrators-brief.md
test("item brief writes the orchestrator's brief into the notes as \"Brief for <kind> round N\" and onto what the card owes; a grill or prototype brief moves a Backlog card to discussing, a reader's leaves it", async () => {
  auditEvents(ask);
  const s = await store();
  await s.fileAsk(audit(), 'a1');
  await triage('audit/T-1');
  const draft = path.join(home, 'brief.md');
  fs.writeFileSync(draft, 'Settled: the footer folds into the sidebar.\nOpen: how it reads on a phone.\n');
  assert.equal((await board('item', 'brief', 'audit/T-1', '--kind', 'reader', '--file', draft, '--site', 'audit')).code, 0);
  assert.equal(t1().phase, 'backlog');
  await startBeside(audit(), 'audit/T-1', 'reader');
  await s.planAgain(audit(), 'audit/T-1', 'grill', { text: 'Ask about mobile' });
  assert.equal(t1().phase, 'discussing');
  assert.deepEqual(t1().briefs.map(({ kind, ask: asked, brief }) => [kind, asked, brief]), [['grill', { text: 'Ask about mobile' }, undefined]]);
  const r = await board('item', 'brief', 'audit/T-1', '--kind', 'grill', '--file', draft, '--site', 'audit');
  assert.deepEqual([r.code, r.err], [0, '']);
  assert.match(r.out, /"Brief for grill round 1" added to its notes; the board launches its grill planner from it/);
  const notes = () => fs.readFileSync(path.join(audit('data'), t1().plan), 'utf8');
  assert.match(unmarked(notes()), /## Brief for grill round 1\nSettled: the footer folds into the sidebar\.\nOpen: how it reads on a phone\.\n/);
  const [grill] = t1().briefs;
  assert.deepEqual([grill.kind, grill.ask, grill.brief.heading, grill.brief.text], ['grill', { text: 'Ask about mobile' }, 'Brief for grill round 1', 'Settled: the footer folds into the sidebar.\nOpen: how it reads on a phone.']);

  // A brief nobody asked for: the orchestrator's own reader, the phase left as it is; the next of a kind is its round 2.
  assert.equal((await board('item', 'brief', 'audit/T-1', '--kind', 'reader', '--file', draft, '--site', 'audit')).code, 0);
  assert.equal((await board('item', 'brief', 'audit/T-1', '--kind', 'reader', '--format', 'page', '--file', draft, '--site', 'audit')).code, 0);
  assert.deepEqual(t1().briefs.map((b) => [b.kind, b.brief.heading, b.brief.report, 'ask' in b]), [['grill', 'Brief for grill round 1', undefined, true], ['reader', 'Brief for reader round 2', undefined, false], ['reader', 'Brief for reader round 3', 'page', false]]);
  assert.equal((await board('item', 'brief', 'audit/T-1', '--kind', 'prototype', '--file', draft, '--site', 'audit')).code, 0);
  assert.equal(t1().phase, 'discussing');

  for (const kind of ['build', 'visual']) assert.match((await board('item', 'brief', 'audit/T-1', '--kind', kind, '--file', draft, '--site', 'audit')).err, /--kind grill, prototype or reader/);
  assert.match((await board('item', 'brief', 'audit/T-1', '--kind', 'grill', '--site', 'audit')).err, /--file <draft.md>/);
  assert.match((await board('item', 'brief', 'audit/T-9', '--kind', 'grill', '--file', draft, '--site', 'audit')).err, /T-9/);
  assert.match((await board('item', 'brief', 'audit/T-1', '--kind', 'grill', '--file', path.join(audit('data'), t1().plan), '--site', 'audit')).err, /notes file of/);});

test("the board's start of a planner takes the oldest written brief of its kind off the card onto its record, and refuses a card with none", async () => {
  auditEvents(ask);
  const s = await store();
  await s.fileAsk(audit(), 'a1');
  await triage('audit/T-1');
  await s.planAgain(audit(), 'audit/T-1', 'grill', { text: 'Ask about mobile' });
  await assert.rejects(s.startPlanner(audit(), 'audit/T-1', 'grill'), /has no grill brief; the orchestrator writes it with item_brief audit\/T-1 --kind grill --file <draft.md>/);
  await assert.rejects(startBeside(audit(), 'audit/T-1', 'reader'), /has no reader brief/);
  assert.equal(fs.existsSync(audit('data', 'agents', 'T-1.json')), false, 'a refused start opens no record');
  const draft = path.join(home, 'brief.md');
  fs.writeFileSync(draft, 'Cover the phone layout.');
  await board('item', 'brief', 'audit/T-1', '--kind', 'grill', '--file', draft, '--site', 'audit');
  const started = await s.startPlanner(audit(), 'audit/T-1', 'grill');
  assert.deepEqual([started.kind, started.text, started.brief.heading, started.brief.text], ['grill', 'Ask about mobile', 'Brief for grill round 1', 'Cover the phone layout.']);
  assert.equal(t1().briefs, undefined, 'the brief left the task');
  const record = read(audit('data', 'agents', 'T-1.json'));
  assert.deepEqual([record.kind, record.dispatched, record.brief.brief.heading, record.brief.ask], ['grill', 'hub', 'Brief for grill round 1', { text: 'Ask about mobile' }]);
  // The planner's own builder start keeps the brief on its record, for a Resume after a Hold.
  assert.equal((await board('builder', 'start', 'audit/T-1', '--kind', 'grill', '--site', 'audit')).code, 0);
  assert.equal(read(audit('data', 'agents', 'T-1.json')).brief.brief.text, 'Cover the phone layout.');

  await board('item', 'brief', 'audit/T-1', '--kind', 'reader', '--file', draft, '--site', 'audit');
  const reader = await startBeside(audit(), 'audit/T-1', 'reader');
  assert.match(reader.agent, /^reader-\d+$/);
  assert.equal(read(audit('data', 'agents', `T-1@${reader.agent}.json`)).brief.brief.heading, 'Brief for reader round 1');
});

test("a planner's record is written once, so no read of it shows a kind without its brief", async () => {
  auditEvents(ask);
  const s = await store();
  await s.fileAsk(audit(), 'a1');
  await triage('audit/T-1');
  const draft = path.join(home, 'brief.md');
  fs.writeFileSync(draft, 'Cover the phone layout.');
  const agents = audit('data', 'agents');
  // Reads every record under agents/ as often as the event loop allows while start runs; true per read that has a kind.
  const watch = async (start) => {
    const reads = [];
    let running = true;
    const poll = (async () => {
      while (running) {
        for (const f of fs.existsSync(agents) ? fs.readdirSync(agents) : []) {
          try { const r = JSON.parse(fs.readFileSync(path.join(agents, f), 'utf8')); if (r.kind) reads.push(Boolean(r.brief)); } catch { /* a file mid-write */ }
        }
        await new Promise((r) => setImmediate(r));
      }
    })();
    try { await start(); } finally { running = false; await poll; }
    return reads;
  };
  await s.planAgain(audit(), 'audit/T-1', 'grill', { text: 'Ask about mobile' });
  await board('item', 'brief', 'audit/T-1', '--kind', 'grill', '--file', draft, '--site', 'audit');
  const grill = await watch(() => s.startPlanner(audit(), 'audit/T-1', 'grill'));
  assert.ok(grill.length && grill.every(Boolean), 'the planner record always has its brief');
  await board('item', 'brief', 'audit/T-1', '--kind', 'reader', '--file', draft, '--site', 'audit');
  const reader = await watch(() => startBeside(audit(), 'audit/T-1', 'reader'));
  assert.ok(reader.every(Boolean), 'the reader record always has its brief');
});

test("the owner's Grill tap on a Backlog card moves it to Discussing; a Start stages it", async () => {
  auditEvents(ask);
  const s = await store();
  await s.fileAsk(audit(), 'a1');
  await triage('audit/T-1');
  await s.planAgain(audit(), 'audit/T-1', 'grill');
  assert.deepEqual([t1().phase, t1().briefs.map((b) => b.kind)], ['discussing', ['grill']]);
  await s.stageImplement(audit(), 'audit/T-1', { text: 'Go with the sidebar.' }, 'tap');
  assert.equal(t1().phase, 'staging');
  assert.doesNotMatch(fs.readFileSync(path.join(audit('data'), t1().plan), 'utf8'), /Go with the sidebar\./, 'the owner\'s words stay in the thread');
});

// docs/adr/2026-11-12-0800-a-written-brief-wakes-the-board-and-going-discussing-drops-owed-briefs.md
test('item brief appends a brief-written event and marks one nobody tapped for "<Kind> requested"; one answering a tap posts no second line', async () => {
  auditEvents(ask);
  const s = await store();
  await s.fileAsk(audit(), 'a1');
  await triage('audit/T-1');
  const draft = path.join(home, 'brief.md');
  fs.writeFileSync(draft, 'Settled: a phone layout.');
  const thread = () => lines(audit('data', 'threads', 'audit__T-1.jsonl')).filter((l) => l.command);
  const events = () => eventLog(audit()).filter((e) => e.kind === 'brief-written');
  assert.equal((await board('item', 'brief', 'audit/T-1', '--kind', 'prototype', '--file', draft, '--site', 'audit')).code, 0);
  assert.deepEqual(events().map((e) => e.data), [{ key: 'audit/T-1', kind: 'prototype' }]);
  const marks = (kind) => thread().filter((l) => String(l.command).startsWith(kind)).map((l) => [l.who, l.text]);
  assert.deepEqual(marks('prototype'), [['claude', 'Prototype requested']]);
  await s.planAgain(audit(), 'audit/T-1', 'grill', { text: 'Ask about mobile' });
  assert.equal((await board('item', 'brief', 'audit/T-1', '--kind', 'grill', '--file', draft, '--site', 'audit')).code, 0);
  assert.equal(events().length, 2);
  assert.deepEqual(marks('grill').filter(([who]) => who === 'claude'), [], "the owner's own request marks where it began");
  // A bare Prototype tap (no text) is the owner's request too: its brief adds no second line.
  await s.planAgain(audit(), 'audit/T-1', 'prototype');
  assert.equal((await board('item', 'brief', 'audit/T-1', '--kind', 'prototype', '--file', draft, '--site', 'audit')).code, 0);
  assert.equal(marks('prototype').filter(([who]) => who === 'claude').length, 1, "a bare tap's brief posts no line");
  // A reader the orchestrator asked for, the kind read from its brief.
  assert.equal((await board('item', 'brief', 'audit/T-1', '--kind', 'reader', '--file', draft, '--site', 'audit')).code, 0);
  assert.deepEqual(marks('reader'), [['claude', 'Reader requested']]);
});

test('a card set to discussing, by item set or a reply, drops its unwritten briefs and keeps the written ones', async () => {
  auditEvents(ask);
  const s = await store();
  await s.fileAsk(audit(), 'a1');
  await s.oweBrief(audit(), 'audit/T-1', 'grill');
  assert.equal(t1().briefs.length, 1);
  assert.equal((await triage('audit/T-1')).code, 0);
  assert.deepEqual([t1().phase, t1().briefs], ['backlog', undefined]);
  await s.oweBrief(audit(), 'audit/T-1', 'grill');
  const draft = path.join(home, 'brief.md');
  fs.writeFileSync(draft, 'Settled.');
  assert.equal((await board('item', 'brief', 'audit/T-1', '--kind', 'reader', '--file', draft, '--site', 'audit')).code, 0);
  assert.equal((await board('item', 'set', 'audit/T-1', '--phase', 'discussing', '--site', 'audit')).code, 0);
  assert.deepEqual(t1().briefs.map((b) => b.kind), ['reader'], 'the unwritten grill goes, the written reader stays');
});

// docs/adr/2026-12-02-1430-an-ask-keeps-its-intent-on-every-path.md
test("triage and a reply keep the brief an ask's request owes, whatever the phase; item set --phase discussing drops it", async () => {
  auditEvents({ ...ask, data: { ...ask.data, request: 'grill' } });
  const s = await store();
  await s.fileAsk(audit(), 'a1');
  const owed = () => (t1().briefs || []).map((b) => [b.kind, b.tap, b.brief]);
  assert.deepEqual(owed(), [['grill', true, undefined]]);
  assert.equal((await triage('audit/T-1')).code, 0);
  assert.deepEqual([t1().phase, owed()], ['backlog', [['grill', true, undefined]]]);
  assert.equal((await board('reply', 'audit/T-1', '--text', 'Here is what I understand.', '--implement', '--site', 'audit')).code, 0);
  assert.deepEqual([t1().phase, owed()], ['backlog', [['grill', true, undefined]]]);
  assert.equal((await board('item', 'set', 'audit/T-1', '--phase', 'discussing', '--site', 'audit')).code, 0);
  assert.deepEqual(owed(), []);
});

// docs/adr/2026-11-13-2050-a-task-filed-by-the-orchestrator-opens-with-its-first-message.md
test("item add --phase discussing writes --text as the card's first thread line, and without it is refused and writes nothing", async () => {
  await store();
  const refused = await board('item', 'add', 'audit/D2', '--parent', 'audit/A1', '--title', 'feat: talk it', '--phase', 'discussing', '--site', 'audit');
  assert.equal(refused.code, 2);
  assert.match(refused.err, /needs --text/);
  assert.equal(read(audit('data', 'items.json')).items.some((i) => i.id === 'D2'), false);
  const r = await board('item', 'add', 'audit/D2', '--parent', 'audit/A1', '--title', 'feat: talk it', '--phase', 'discussing', '--text', 'Opening message.', '--site', 'audit');
  assert.deepEqual([r.code, r.err], [0, '']);
  assert.deepEqual(lines(audit('data', 'threads', 'audit__D2.jsonl')).filter((l) => !l.command).map((l) => [l.who, l.text]), [['claude', 'Opening message.']]);
  assert.match((await board('item', 'add', 'audit/D3', '--parent', 'audit/A1', '--title', 'feat: later', '--blocked-until', 'the release ships', '--text', 'x', '--site', 'audit')).err, /--text goes with/);
});

