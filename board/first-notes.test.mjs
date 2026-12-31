// [createItem owns a task's first notes](../docs/adr/2026-12-22-1146-createitem-owns-a-tasks-first-notes.md): every task
// is made with its lead sections, whose Original task says where it came from, and item triage fills in the rest.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { noteStamp } from './questions.mjs';
import { board, home, site, read, write } from './board-fixture.mjs';

const audit = (...p) => site('audit', ...p);
const items = () => read(audit('data', 'items.json')).items;
const notesOf = (key) => fs.readFileSync(audit('data', items().find((i) => `audit/${i.id}` === key).plan), 'utf8');
const addEvents = (...events) => fs.appendFileSync(audit('data', 'events.jsonl'), events.map((e) => `${JSON.stringify(e)}\n`).join(''));
const TS = '2026-12-22T07:00:00Z';
const at = noteStamp(new Date(TS));
const ask = (id, text, data = {}) => ({ id, ts: TS, kind: 'ask', data: { text, ...data } });
const store = () => { process.env.HOME = home; return import('./store.mjs'); };
const triage = (key) => board('item', 'triage', key, '--title', 'fix(board): sorted', '--phase', 'discussing', '--summary', 'Read it.\n\n## Why\nIt jumps.', '--site', 'audit');
const originalOf = (notes) => notes.slice(notes.indexOf('## Original task'), notes.indexOf('## Orchestrator triage'));

/** @type {Record<string, [ReturnType<typeof ask>, string]>} */
const ASKS = {
  board: [ask('a1', 'Fix the header\n## It jumps'), `Asked by the owner, ${at}:\n\n> Fix the header\n> ## It jumps`],
  slack: [ask('a2', 'Ann: pin the sidebar', { routed: { via: 'slack', by: 'Ann', slack: { channel: 'D1', thread_ts: '1.1', ts: '1.1' } } }), `Asked on Slack by Ann, ${at}:\n\n> Ann: pin the sidebar`],
  session: [ask('a3', 'Cache the config', { routed: { via: 'handoff', by: 'Maya', reason: 'r', at: TS } }), `Filed by an external session, ${at}:\n\n> Cache the config`],
};
for (const [from, [event, original]] of Object.entries(ASKS)) {
  test(`an ask from ${from} has its lead sections as it is filed, and triage leaves its Original task as it was`, async () => {
    addEvents(event);
    const key = await (await store()).fileAsk(audit(), event.id);
    assert.equal(notesOf(key), `# ${event.data.text.split('\n')[0]}\n\n## Original task\n${original}\n\n## Orchestrator triage\n\n## Working notes\n`);
    const r = await triage(key);
    assert.deepEqual([r.code, r.err], [0, '']);
    assert.equal(notesOf(key), `# fix(board): sorted\n\n## Original task\n${original}\n\n## Orchestrator triage\nRead it.\n\n#### Why\nIt jumps.\n\n## Working notes\n`);
  });
}

test('an ask filed before its event is written, as the board server files one, holds its words', async () => {
  const key = await (await store()).fileAsk(audit(), 'a1', ask('a1', 'Fix the header'));
  assert.match(notesOf(key), new RegExp(`## Original task\\nAsked by the owner, ${at}:\\n\\n> Fix the header\\n`));
});

test('the notes an ask came with sit under Working notes, and triage keeps them there', async () => {
  addEvents(ask('a1', 'Choose the scripts', { notes: 'Ask first.\n\n## Orchestrator triage\nNot the board\'s.\n', asked: { by: 'onboarding' } }));
  const key = await (await store()).fileAsk(audit(), 'a1');
  const working = '## Working notes\nAsk first.\n\n### Orchestrator triage\nNot the board\'s.\n';
  assert.ok(notesOf(key).endsWith(`## Orchestrator triage\n\n${working}`), notesOf(key));
  assert.equal((await triage(key)).code, 0);
  assert.ok(notesOf(key).endsWith(`#### Why\nIt jumps.\n\n${working}`), notesOf(key));
});

test('an ask edited while its task is New has its Original task and title rewritten; once sorted, they stay', async () => {
  const s = await store();
  addEvents(ask('a1', 'Fix the header'));
  const key = await s.fileAsk(audit(), 'a1');
  addEvents({ id: 'x1', ts: '2026-12-22T07:01:00Z', kind: 'ask-edited', data: { id: 'a1', text: 'Fix the footer\nIt costs $& and $1' } });
  assert.equal(await s.retitleAskCard(audit(), 'a1'), key);
  assert.equal(notesOf(key), `# Fix the footer\n\n## Original task\nAsked by the owner, ${at}:\n\n> Fix the footer\n> It costs $& and $1\n\n## Orchestrator triage\n\n## Working notes\n`);
  assert.match((await triage(key)).err, /was edited at .* after you read it/, 'the refusal shows the edit, so the next run goes through');
  const sorted = await triage(key);
  assert.deepEqual([sorted.code, sorted.err], [0, '']);
  addEvents({ id: 'x2', ts: '2026-12-22T07:02:00Z', kind: 'ask-edited', data: { id: 'a1', text: 'Fix the nav' } });
  assert.equal(await s.retitleAskCard(audit(), 'a1'), null);
  assert.match(originalOf(notesOf(key)), /> Fix the footer/);
});

test('a New task filed before the board led its notes is led by its triage', async () => {
  addEvents(ask('a1', 'Fix the header'));
  write(audit('data', 'items.json'), { ...read(audit('data', 'items.json')), items: [{ id: 'T-1', title: 'Fix the header', lane: 'todo', from_ask: 'a1', plan: 't-1-notes.md' }] });
  write(audit('data', 't-1-notes.md'), '# Fix the header\n\nCame with it.');
  assert.equal((await triage('audit/T-1')).code, 0);
  assert.equal(notesOf('audit/T-1'), `# fix(board): sorted\n\n## Original task\nAsked by the owner, ${at}:\n\n> Fix the header\n\n## Orchestrator triage\nRead it.\n\n#### Why\nIt jumps.\n\n## Working notes\nCame with it.\n`);
});

test("a task filed from a reviewer's Slack message quotes it, and a task filed from that one carries the quote", async () => {
  const sent = Date.parse(TS) / 1000;
  const said = (id, data) => ({ id, ts: TS, kind: 'slack-question', data: { channel: 'D1', ts: `${sent}.000100`, thread_ts: '1.0', ...data } });
  addEvents(said('s1', { text: 'Can we have\nper-key limits?', from: 'reviewer', reviewer: 'Ann' }), said('s2', { text: 'Do this one', from: 'owner', reviewer: 'Ann' }));
  const file = async (id) => {
    const r = await board('slack', 'task', id, 'audit', '--site', 'audit', '--title', 'feat: limits', '--notes', 'Per key.');
    assert.deepEqual([r.code, r.err], [0, '']);
    return `audit/${items().at(-1).id}`;
  };
  const ann = await file('s1');
  const words = [`Asked on Slack by Ann, ${at}:`, '', '> Can we have', '> per-key limits?'];
  assert.equal(notesOf(ann), `# feat: limits\n\n## Original task\n${words.join('\n')}\n\n## Orchestrator triage\nPer key.\n\n## Working notes\n`);
  assert.match(notesOf(await file('s2')), new RegExp(`## Original task\\nAsked on Slack by the owner, ${at}:\\n\\n> Do this one\\n`));
  const r = await board('item', 'add', 'audit', '--site', 'audit', '--phase', 'discussing', '--text', 'First.', '--title', 'feat: beside', '--parent', ann, '--notes', 'N.');
  assert.deepEqual([r.code, r.err], [0, '']);
  const quoted = words.map((l) => (l ? `> ${l}` : '>')).join('\n');
  assert.equal(originalOf(notesOf(`audit/${items().at(-1).id}`)), `## Original task\nFrom ${ann}: feat: limits\n\n${quoted}\n\n`);
});

// The Done archive's one task, D1, with its resolved question, linked by each flag that names a task.
const archived = () => {
  write(audit('data', 'done-archive.json'), { cards: [{
    key: 'audit/D1', file: 'audit', archived_at: TS, closed_at: TS, asks: [],
    item: { id: 'D1', title: 'feat: shipped', lane: 'done', closed_at: TS, lane_at: TS, related: ['audit/A1'] },
    questions: [{ id: 'q-d1', topic: 'item:audit/D1', question: 'Which badge?', options: [{ id: 'a', label: 'The dot' }], resolved: 'Answered', resolved_at: TS }],
  }] });
};
const restored = (flag) => {
  assert.equal(items().filter((i) => i.id === 'D1').length, 1, `${flag}: the task is in its item file, once`);
  assert.deepEqual(read(audit('data', 'owner.json')).items.filter((q) => q.id === 'q-d1').map((q) => q.resolved), ['Answered'], `${flag}: with its question`);
  assert.equal(fs.existsSync(audit('data', 'done-archive.json')), false, `${flag}: and out of the archive`);
};
const D1 = 'audit/D1';
const ADD = { '--relate': ['--parent', 'audit/A1'], '--parent': [], '--blocked-by': ['--parent', 'audit/A1'], '--blocks': ['--parent', 'audit/A1'] };
for (const [flag, more] of Object.entries(ADD)) {
  test(`item add ${flag} naming an archived task keeps both tasks`, async () => {
    archived();
    const r = await board('item', 'add', 'audit', '--site', 'audit', '--phase', 'discussing', '--text', 'First.', '--title', 'feat: next', flag, D1, ...more);
    assert.deepEqual([r.code, r.err], [0, '']);
    restored(flag);
    assert.equal(items().filter((i) => i.title === 'feat: next').length, 1);
  });
}
for (const flag of ['--relate', '--related', '--unrelate', '--parent', '--blocked-by']) {
  test(`item set ${flag} naming an archived task keeps it`, async () => {
    archived();
    const r = await board('item', 'set', 'audit/A1', flag, D1, '--site', 'audit');
    assert.deepEqual([r.code, r.err], [0, '']);
    restored(flag);
  });
}
