// docs/adr/2026-12-01-1706-a-tasks-notes-lead-with-original-task-triage-and-working-notes.md: item triage makes a new
// task's notes with three lead sections, Original task, Orchestrator triage and Working notes, and every later write
// appends into one of the last two; notes made before keep their shape.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { buildBoard, orchestratorWaits } from './domain.mjs';
import { noteStamp } from './questions.mjs';
import { board, home, site, read, write, run, unmarked } from './board-fixture.mjs';

const audit = (...p) => site('audit', ...p);
const auditEvents = (...events) => fs.appendFileSync(audit('data', 'events.jsonl'), events.map((e) => JSON.stringify(e) + '\n').join(''));
const TS = '2026-11-15T07:00:00Z';
const ask = (id, text, data = {}) => ({ id, ts: TS, kind: 'ask', data: { text, ...data } });
async function fileAsk(id) {
  process.env.HOME = home;
  const store = await import('./store.mjs');
  return store.fileAsk(audit(), id);
}
const item = (id) => read(audit('data', 'items.json')).items.find((i) => i.id === id);
const notesOf = (id) => fs.readFileSync(audit('data', item(id).plan), 'utf8');
const draft = (body) => {
  const file = path.join(home, `draft-${Math.random().toString(36).slice(2)}.md`);
  fs.writeFileSync(file, body);
  return file;
};
const triage = (key, summary = 'The header jumps because it is sticky.') => board('item', 'triage', key, '--title', 'fix(board): the header jumps', '--phase', 'discussing', '--summary', summary, '--site', 'audit');
const at = noteStamp(new Date(TS));
const MARK = /<!-- at \d{4}-\d\d-\d\d \d\d:\d\d -->/;

test("item triage writes the new task's notes: Original task with the ask's words verbatim and who asked, then Orchestrator triage, then an empty Working notes", async () => {
  auditEvents(ask('a1', 'Fix the header\n## It jumps\non scroll'));
  const key = await fileAsk('a1');
  const r = await triage(key, 'Sticky header, likely the scroll handler.');
  assert.deepEqual([r.code, r.err], [0, '']);
  assert.equal(notesOf('T-1'), [
    '# fix(board): the header jumps', '',
    '## Original task', `Asked by the owner, ${at}:`, '', '> Fix the header', '> ## It jumps', '> on scroll', '',
    '## Orchestrator triage', 'Sticky header, likely the scroll handler.', '',
    '## Working notes', '',
  ].join('\n'));
  // The notes triage writes are not the investigation: the investigate wait stays until item notes.
  const waits = () => orchestratorWaits(buildBoard({ now: Date.now(), events: [ask('a1', 'x')], files: [{ slug: 'audit', agents: {}, itemFile: read(audit('data', 'items.json')) }], threads: {}, prs: {}, owner: {} }));
  assert.ok(waits().some((w) => w.kind === 'investigate' && w.key === key));
  assert.equal((await board('item', 'notes', key, '--heading', 'Investigation', '--file', draft('It is the scroll handler.'), '--site', 'audit')).code, 0);
  assert.equal(waits().some((w) => w.kind === 'investigate' && w.key === key), false);
});

// docs/adr/2026-12-02-1430-an-ask-keeps-its-intent-on-every-path.md
test('item triage keeps the notes an ask came with under Working notes, its headings one level down', async () => {
  auditEvents(ask('a1', 'Choose the scripts', { request: 'grill', notes: 'Ask first.\n\n## Questions\nOne round.\n', asked: { by: 'onboarding' } }));
  await fileAsk('a1');
  assert.equal((await triage('audit/T-1')).code, 0);
  const notes = notesOf('T-1');
  assert.match(notes, new RegExp(`^## Original task\\nFiled by the board's onboarding, ${at}:\\n\\n> Choose the scripts\\n`, 'm'));
  assert.ok(notes.endsWith('## Working notes\nAsk first.\n\n### Questions\nOne round.\n'), notes);
});

test('Original task names who filed an ask that is not the owner\'s, and the owner on Slack by name', async () => {
  auditEvents(
    ask('a1', 'Cache the config', { asked: { by: 'orchestrator' } }),
    ask('a2', 'Ann: @kickflip pin the sidebar', { routed: { via: 'slack', by: 'Ann', slack: { channel: 'D1', thread_ts: '1.1', ts: '1.1' } } }),
  );
  const [k1, k2] = [await fileAsk('a1'), await fileAsk('a2')];
  assert.equal((await triage(k1)).code, 0);
  assert.equal((await triage(k2)).code, 0);
  assert.match(notesOf('T-1'), new RegExp(`^## Original task\\nFiled by the orchestrator, ${at}:\\n\\n> Cache the config\\n`, 'm'));
  assert.match(notesOf('T-2'), new RegExp(`^## Original task\\nAsked on Slack by Ann, ${at}:\\n\\n> Ann: @kickflip pin the sidebar\\n`, 'm'));
});

test('item triage needs --summary, but a fold takes none', async () => {
  auditEvents(ask('a1', 'Fix the header'), ask('a2', 'Fix the header again'));
  const key = await fileAsk('a1');
  const filed = notesOf('T-1');
  // run spawns the CLI as it is, with no fixture stub adding a summary.
  const r = run('board.mjs', ['item', 'triage', key, '--title', 'fix(board): x', '--phase', 'discussing', '--site', 'audit']);
  assert.equal(r.code, 1);
  assert.match(r.err, /item triage needs --summary "<your understanding of the task>"/);
  assert.deepEqual([item('T-1').phase, notesOf('T-1')], [undefined, filed], 'a refusal writes nothing');
  const k2 = await fileAsk('a2');
  assert.match((await board('item', 'triage', k2, '--fold-into', 'audit/A1', '--summary', 'x', '--site', 'audit')).err, /--fold-into .* takes only --text/);
  const fold = await board('item', 'triage', k2, '--fold-into', 'audit/A1', '--site', 'audit');
  assert.deepEqual([fold.code, fold.err], [0, '']);
});

test('item notes appends a sub-section to the end of Working notes, its headings kept below it; --section triage appends a stamped paragraph to Orchestrator triage', async () => {
  auditEvents(ask('a1', 'Fix the header'));
  const key = await fileAsk('a1');
  assert.equal((await triage(key, 'First read.')).code, 0);
  assert.equal((await board('item', 'notes', key, '--heading', 'Investigation', '--file', draft('It is sticky.\n## Detail\n```\n## not a heading\n```'), '--site', 'audit')).code, 0);
  const more = await board('item', 'notes', key, '--section', 'triage', '--file', draft('Second read: the scroll handler.'), '--site', 'audit');
  assert.deepEqual([more.code, more.err], [0, '']);
  assert.match(more.out, /added to its notes' Orchestrator triage/);
  assert.equal((await board('item', 'notes', key, '--section', 'working', '--heading', 'Plan', '--file', draft('Drop the sticky.'), '--site', 'audit')).code, 0);
  const notes = notesOf('T-1');
  const [stamp] = notes.match(new RegExp(`^${MARK.source}$`, 'm'));
  // Each appended section's heading is dated; the lead sections and the headings inside one are not.
  assert.equal(notes.slice(notes.indexOf('## Orchestrator triage')).replace(new RegExp(`(?<= )${MARK.source}$`, 'gm'), '<at>'), [
    '## Orchestrator triage', 'First read.', '', stamp, 'Second read: the scroll handler.', '',
    '## Working notes', '',
    '### Investigation <at>', 'It is sticky.', '##### Detail', '```', '## not a heading', '```', '',
    '### Plan <at>', 'Drop the sticky.', '',
  ].join('\n'));
  // Original task is the board's: no section writes it, and a triage addition takes no heading.
  assert.match((await board('item', 'notes', key, '--section', 'original', '--heading', 'x', '--file', draft('x'), '--site', 'audit')).err, /--section takes triage or working/);
  assert.match((await board('item', 'notes', key, '--section', 'triage', '--heading', 'x', '--file', draft('x'), '--site', 'audit')).err, /--section triage adds to Orchestrator triage, which takes no --heading/);
});

test("a brief lands under Working notes and is counted there, and a fold's headings nest below its sub-section", async () => {
  auditEvents(ask('a1', 'Fix the header'));
  const key = await fileAsk('a1');
  assert.equal((await board('item', 'triage', key, '--title', 'fix(board): the header jumps', '--phase', 'discussing', '--summary', 'Grill it.', '--site', 'audit')).code, 0);
  for (const n of [1, 2]) {
    const r = await board('item', 'brief', key, '--kind', 'grill', '--file', draft(`Round ${n}.`), '--site', 'audit');
    assert.deepEqual([r.code, r.err], [0, ''], `round ${n}`);
  }
  const notes = notesOf('T-1');
  assert.match(unmarked(notes), /\n## Working notes\n\n### Brief for grill round 1\nRound 1\.\n\n### Brief for grill round 2\nRound 2\.\n$/);
  const items = read(audit('data', 'items.json'));
  items.items.find((i) => i.id === 'A1').plan = 'a1-notes.md';
  write(audit('data', 'items.json'), items);
  write(audit('data', 'a1-notes.md'), '# feat: one\n\n## Plan\nDo it.\n');
  assert.equal((await board('item', 'notes', key, '--from', 'audit/A1', '--site', 'audit')).code, 0);
  assert.match(unmarked(notesOf('T-1')), /\n### Folded from A1 "feat: one"\n#### feat: one\n\n##### Plan\nDo it\.\n$/);
});

test('item notes drops a date typed in brackets at a heading\'s end, and keeps one that is part of the words', async () => {
  auditEvents(ask('a1', 'Fix the header'));
  const key = await fileAsk('a1');
  assert.equal((await triage(key)).code, 0);
  const headings = [
    ['Grill (12/24)', 'Grill'],
    ['Answers (orchestrator, 12/24 14:05)', 'Answers (orchestrator)'],
    ['Blocked since (12/27)', 'Blocked since'],
    ['The 12/24 outage', 'The 12/24 outage'],
    ['Waiting (blocked until 12/27)', 'Waiting (blocked until 12/27)'],
  ];
  for (const [heading] of headings) assert.equal((await board('item', 'notes', key, '--heading', heading, '--file', draft('x'), '--site', 'audit')).code, 0);
  assert.deepEqual([...unmarked(notesOf('T-1')).matchAll(/^### (.*)$/gm)].map((m) => m[1]), headings.map(([, kept]) => kept));
});

test("a task's notes from before the lead sections keep their shape: item notes appends a top section, and --section triage is refused", async () => {
  const notes = '# feat: one\n\n## Plan\nDo it.\n';
  const items = read(audit('data', 'items.json'));
  items.items.find((i) => i.id === 'A1').plan = 'a1-notes.md';
  write(audit('data', 'items.json'), items);
  write(audit('data', 'a1-notes.md'), notes);
  assert.equal((await board('item', 'notes', 'audit/A1', '--heading', 'Findings', '--file', draft('Found it.\n## Inner'), '--site', 'audit')).code, 0);
  assert.equal(unmarked(fs.readFileSync(audit('data', 'a1-notes.md'), 'utf8')), `${notes}\n## Findings\nFound it.\n## Inner\n`);
  assert.match((await board('item', 'notes', 'audit/A1', '--section', 'triage', '--file', draft('x'), '--site', 'audit')).err, /audit\/A1's notes have no Orchestrator triage \(item triage writes it on tasks triaged since the lead sections\); add a section with --heading/);
});
