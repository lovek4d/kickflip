// [An ask for the owner's Start or Done ends at the task's next move](../docs/adr/2026-12-23-1830-an-ask-for-the-owners-start-or-done-ends-at-the-tasks-next-move.md)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { asActor, ORCHESTRATOR, stampEnv } from './actor.mjs';
import { READER } from './agent-kinds.mjs';
import { board, boardWith, home, lines, question, read, site, write } from './board-fixture.mjs';
import { appendCommand, appendMessage, appendStatus, appendThreadLine, moveCard, recordOwnerTap, tagItem } from './cards.mjs';
import { buildBoard, movesOf } from './domain.mjs';
import { editItem } from './edit-item.mjs';
import { MIGRATIONS } from './migrations.mjs';
import { endsAsk } from './owner-ask.mjs';
import { startBeside } from './planner-runs.mjs';
import { addQuestions, appendNotes, resolveQuestion } from './questions.mjs';
import { recommendReply } from './recommend.mjs';
import { moveTodo } from './todo-phase.mjs';

const AT = '2026-12-20T10:00:00.000Z';
const KEY = 'audit/A1';
const audit = (...p) => site('audit', ...p);
const itemsFile = () => audit('data', 'items.json');
const a1 = () => read(itemsFile()).items.find((i) => i.id === 'A1');
const ask = (on = 'implement') => ({ on, at: AT });
// A1 as a discussed Todo task the owner's tap is asked on, with fields over it.
const asked = (fields = {}) => {
  process.env.HOME = home;
  const file = read(itemsFile());
  write(itemsFile(), { ...file, items: file.items.map((i) => (i.id === 'A1' ? { ...i, title: 'feat(board): one', lane: 'todo', phase: 'discussing', talked_at: AT, waits_on_owner: ask(), ...fields } : i)) });
};
const draft = (words, name = 'draft.md') => { const file = path.join(home, name); fs.writeFileSync(file, words); return file; };
const cli = async (...args) => {
  const r = await board(...args, '--site', 'audit');
  assert.deepEqual([r.code, r.err], [0, ''], args.join(' '));
  return r.out;
};
const say = (line) => appendThreadLine(audit(), KEY, { ts: AT, who: 'claude', text: 'x', ...line });
const events = (...list) => fs.appendFileSync(audit('data', 'events.jsonl'), list.map((e) => JSON.stringify({ ts: AT, ...e }) + '\n').join(''));

const ENDS = {
  "the orchestrator's thread line": () => cli('thread', KEY, '--text', 'One more thought.'),
  "the orchestrator's reply": () => { asked({ from_ask: 'e1' }); return cli('reply', KEY, '--text', 'One more thought.'); },
  "the orchestrator's reply to a message": () => {
    events({ id: 'm1', kind: 'item-message', data: { key: KEY, text: 'And phones?' } });
    return cli('reply', 'm1', '--text', 'Phones too.');
  },
  "the orchestrator's reply to the owner's answers": () => {
    write(audit('data', 'owner.json'), { topics: [], items: [question('q1', { topic: `item:${KEY}`, resolved: 'Sent' })] });
    events({ id: 'a1', kind: 'owner-answer', data: { id: 'q1', choice: 'A' } });
    return cli('reply', 'a1', '--text', 'Thanks, noted.');
  },
  'a question': () => addQuestions(audit(), question('q1', { topic: `item:${KEY}` })),
  'a brief that moves no phase': () => cli('item', 'brief', KEY, '--kind', 'reader', '--format', 'page', '--file', draft('Draw it.')),
  "a planner's brief": () => cli('item', 'brief', KEY, '--kind', 'grill', '--file', draft('Ask.')),
  'an agent starting': async () => {
    await cli('item', 'brief', KEY, '--kind', 'reader', '--file', draft('Read it.'));
    asked({ briefs: a1().briefs });
    await startBeside(audit(), KEY, READER);
  },
  "an agent's report, answer, page, prototype or question to the orchestrator": async () => {
    for (const kind of ['report', 'agent-answer', 'visual', 'prototype', 'builder-ask', 'builder-answer']) {
      asked();
      await say({ kind });
      assert.equal(a1().waits_on_owner, undefined, kind);
    }
  },
  "someone's comment brought in": () => appendMessage(audit(), KEY, { text: 'Is this still on?', who: 'Maya', via: 'slack' }),
  'a move to another phase': () => editItem(audit(), KEY, (item) => { moveTodo(item, 'staging', { by: 'tap' }); }),
  'a move to another lane': () => moveCard(audit(), KEY, 'progress', 'a build started', 'reading'),
  'a move to another phase of its lane': async () => {
    asked({ lane: 'review', phase: 'draft', waits_on_owner: ask('close') });
    await moveCard(audit(), KEY, 'review', 'it waits on review', 'merge');
  },
};
for (const [what, act] of Object.entries(ENDS)) {
  test(`${what} ends the ask`, async () => {
    asked();
    await act();
    assert.equal(a1().waits_on_owner, undefined);
  });
}

const KEEPS = {
  'a Related to line': () => appendCommand(audit(), KEY, { command: 'related', card: 'audit/A2' }),
  'an Unblocked line': () => appendStatus(audit(), KEY, 'unblocked', { lifted: 'its block was lifted' }),
  'a tag': () => tagItem(audit(), KEY, { tag: ['later'], untag: undefined, sendId: undefined }),
  'a ticket made': () => appendStatus(audit(), KEY, 'ticket-made', { ticket: '#12', source: 'GitHub' }),
  'a note': () => appendNotes(audit(), KEY, 'Later', 'A thought.'),
  "a bot's comment": () => appendMessage(audit(), KEY, { text: 'Linked.', who: 'GitHub', via: 'github', bot: true }),
  "a running agent's progress": () => say({ kind: 'status', run: AT }),
  'the board placing it in the phase it is in': () => moveCard(audit(), KEY, 'todo', 'nothing builds it', 'discussing'),
};
for (const [what, act] of Object.entries(KEEPS)) {
  test(`${what} keeps the ask`, async () => {
    asked();
    await act();
    assert.deepEqual(a1().waits_on_owner, ask());
  });
}

test('the kind of a line decides, never its words', () => {
  assert.deepEqual([endsAsk({ ts: AT, text: 'Related to #7' }), endsAsk({ ts: AT, command: 'related', text: 'One more thought.' })], [true, false]);
  assert.deepEqual([endsAsk({ ts: AT, kind: 'hub', line: 'questions-added' }), endsAsk({ ts: AT, kind: 'hub', line: 'unblocked' })], [true, false]);
});

test('Start asked, then a grill briefed that ends with nothing new asked, shows no Start ask', async () => {
  asked();
  const shown = () => buildBoard({ now: Date.parse(AT), threads: {}, working: {}, prs: {}, owner: {}, events: [], files: [{ slug: 'audit', agents: {}, itemFile: { items: [a1()] } }] }).items[0];
  assert.equal(shown().action?.kind, 'implement');
  await cli('item', 'brief', KEY, '--kind', 'grill', '--file', draft('Ask.'));
  await editItem(audit(), KEY, (item) => { delete item.briefs; });
  assert.deepEqual([shown().phase, shown().ownerWait, shown().action], ['discussing', null, null]);
});

test('a line that asks again keeps one ask, with the new time', async () => {
  for (const args of [['thread', KEY, '--text', 'Tap Start.', '--implement'], ['reply', KEY, '--text', 'Tap Start.', '--implement']]) {
    asked({ from_ask: 'e1' });
    assert.doesNotMatch(await cli(...args), /ended your ask/);
    const { on, at, ...rest } = a1().waits_on_owner;
    assert.deepEqual([on, at > AT, rest], ['implement', true, {}], args[0]);
  }
});

test('a question resolved with a flag leaves its ask, though its note goes in the thread', async () => {
  asked({ waits_on_owner: undefined });
  await addQuestions(audit(), question('q1', { topic: `item:${KEY}` }));
  await resolveQuestion(audit(), 'q1', 'Build it as drawn.', { waitsOn: 'implement' });
  assert.equal(a1().waits_on_owner.on, 'implement');
  assert.equal(lines(audit('data', 'threads', 'audit__A1.jsonl')).at(-1).text, 'Build it as drawn.');
});

test('the command whose line ended an ask says so and names both flags, to the orchestrator alone', async () => {
  asked();
  assert.match(await cli('thread', KEY, '--text', 'One more thought.'), /ended your ask for the owner's Start on .*--implement.*--close/);
  assert.doesNotMatch(await cli('thread', KEY, '--text', 'And another.'), /ended your ask/);
  asked({ waits_on_owner: ask('close') });
  assert.match(await cli('item', 'brief', KEY, '--kind', 'reader', '--file', draft('Read it.')), /ended your ask for the owner's Done on /);
  asked();
  const page = draft('<!doctype html><title>One</title>', 'one.html');
  const drawn = await boardWith(['visual', 'add', KEY, '--file', page, '--title', 'One', '--site', 'audit'], stampEnv('reading', { key: KEY, agent: 'reader-1', label: 'Reader' }));
  assert.deepEqual([drawn.code, a1().waits_on_owner], [0, undefined]);
  assert.doesNotMatch(drawn.out, /ended your ask/);
});

test("the owner's Cancel makes a new ask as it moves the task", async () => {
  asked({ phase: 'ready', ready_at: AT, waits_on_owner: undefined });
  await recordOwnerTap(audit(), 'card-cancel', { key: KEY });
  assert.deepEqual([a1().phase, a1().waits_on_owner.on], ['discussing', 'implement']);
});

test('a phase a task is already in, and Backlog read as Discussing, keep its ask', () => {
  const item = { id: 'T1', lane: 'todo', phase: 'backlog', waits_on_owner: ask() };
  moveTodo(item, 'discussing');
  assert.deepEqual([item.phase, item.waits_on_owner], ['backlog', ask()]);
  moveTodo(item, 'staging', { by: 'tap' });
  assert.equal(item.waits_on_owner, undefined);
});

// A reopened task the owner wrote on waits in In Progress; the Done the orchestrator then asks for places it In Review.
test('the move an ask for Done itself makes keeps the ask', async () => {
  const done = { on: 'close', at: '2026-12-20T10:30:00.000Z' };
  asked({ lane: 'progress', phase: 'reading', reopened_at: AT, waits_on_owner: done });
  const built = () => buildBoard({
    now: Date.parse('2026-12-20T11:00:00.000Z'), working: {}, prs: {}, owner: {}, threads: { [KEY]: [{ ts: '2026-12-20T10:20:00.000Z', who: 'claude', text: 'Noted.' }] },
    events: [{ id: 'm1', ts: '2026-12-20T10:10:00.000Z', kind: 'item-message', data: { key: KEY, text: 'One more thing' } }],
    files: [{ slug: 'audit', agents: { A1: { main: { kind: 'claude', started: '2026-12-20T10:05:00.000Z', done: '2026-12-20T10:08:00.000Z' } } }, itemFile: { items: [a1()] } }],
  });
  const [move] = movesOf(built());
  assert.equal(move.to, 'review');
  await moveCard(audit(), move.key, move.to, move.why, move.phase, move.from);
  assert.deepEqual([a1().lane, a1().waits_on_owner], ['review', done]);
  assert.deepEqual(movesOf(built()), [], 'and it settles there');
});

test('a recommended reply is the orchestrator speaking', async () => {
  asked();
  events({ id: 'm1', kind: 'item-message', data: { key: KEY, text: 'Hi', slack: { link: 'https://x.slack.com/1', by: 'Ann', thread: { channel: 'C1', thread_ts: '1.0' } } } });
  await asActor(ORCHESTRATOR, () => recommendReply(audit(), KEY, 'm1', 'Yes, today.'));
  assert.equal(a1().waits_on_owner, undefined);
});

test('the migration drops each ask its task had moved on from, and the phase and lane from the rest', async () => {
  const mark = (phase, lane = 'todo') => ({ ...ask(), phase, lane });
  const items = [
    { id: 'S1', lane: 'todo', phase: 'discussing', waits_on_owner: mark('discussing') }, { id: 'S2', waits_on_owner: mark('new') },
    { id: 'G1', lane: 'todo', phase: 'grilling', waits_on_owner: mark('discussing') }, { id: 'G2', lane: 'review', waits_on_owner: mark('new') },
    { id: 'N1', lane: 'todo', phase: 'discussing', waits_on_owner: ask() }, { id: 'N2', lane: 'todo', phase: 'discussing' },
  ];
  write(itemsFile(), { ...read(itemsFile()), items });
  const migrate = () => MIGRATIONS.find((m) => m.id === 'owner-asks').run({ site: audit() });
  assert.deepEqual(await migrate(), ['items.json: dropped the old asks of G1, G2']);
  assert.deepEqual(read(itemsFile()).items.map((i) => [i.id, i.waits_on_owner]), [['S1', ask()], ['S2', ask()], ['G1', undefined], ['G2', undefined], ['N1', ask()], ['N2', undefined]]);
  assert.deepEqual(await migrate(), []);
});
