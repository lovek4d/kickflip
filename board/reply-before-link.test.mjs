import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { home, site, lines, board, read, write } from './board-fixture.mjs';
import * as store from './store.mjs';
import { asActor } from './actor.mjs';

// docs/adr/2026-11-16-0946-a-link-onto-a-card-awaiting-a-reply-needs-that-reply-first.md
const thread = (id) => (fs.existsSync(site('audit', 'data', 'threads', `audit__${id}.jsonl`)) ? lines(site('audit', 'data', 'threads', `audit__${id}.jsonl`)).map(({ ts, actor, ...m }) => { assert.deepEqual(actor, { role: 'orchestrator' }); return m; }) : []);
const card = (id) => {
  const file = site('audit', 'data', 'items.json');
  write(file, { ...read(file), items: [...read(file).items, { id, title: `feat: ${id.toLowerCase()}`, lane: 'todo', phase: 'discussing' }] });
};
// The owner's message on card id waits on the orchestrator's reply, as the board server lists it.
const awaiting = (id, since = '2026-11-16T09:00:00.000Z') => write(site('audit', 'data', 'orchestrator-waits.json'), { waits: [{ key: `audit/${id}`, ref: id, title: id, kind: 'reply', since }] });
const cli = (...args) => board(...args, '--site', 'audit');
const FOLLOW_UP = ['item', 'add', 'audit', '--title', 'feat: a follow-up', '--notes', 'Notes.', '--phase', 'discussing', '--text', 'First.'];
const add = async (...args) => {
  const r = await cli(...FOLLOW_UP, ...args);
  assert.equal(r.code, 0, r.err);
  return /added as audit\/(T-\d+)/.exec(r.out)[1];
};
const said = (m) => (m.command ? `${m.command} ${m.card}` : m.text);

test('a link onto a card awaiting a reply is refused without --reply-on, naming the card and the flag; with it the reply comes first, then the link line', async () => {
  card('W1');
  awaiting('W1');
  const refused = await cli(...FOLLOW_UP, '--parent', 'W1');
  assert.equal(refused.code, 1);
  assert.match(refused.err, /audit\/W1 waits on your reply to the owner: pass --reply-on "<your reply>"/);
  assert.deepEqual(thread('W1'), [], 'a refusal writes nothing');
  const child = await add('--parent', 'W1', '--reply-on', 'Filed it as a follow-up.');
  assert.deepEqual(thread('W1').map(said), ['Filed it as a follow-up.', `created audit/${child}`]);
  assert.equal(thread('W1')[0].who, 'claude');
  // That reply answered the owner; their next message waits again, and --relate on item set and item triage, and
  // --blocked-by, refuse the same way.
  awaiting('W1', new Date().toISOString());
  card('W2');
  fs.appendFileSync(site('audit', 'data', 'events.jsonl'), `${JSON.stringify({ id: 'o1', ts: new Date().toISOString(), kind: 'ask', data: { text: 'Fix it' } })}\n`);
  const fresh = await store.fileAsk(site('audit'), 'o1');
  for (const args of [['item', 'set', 'audit/W2', '--relate', 'W1'], ['item', 'set', 'audit/W2', '--blocked-by', 'W1'], ['item', 'triage', fresh, '--title', 'feat: child', '--phase', 'discussing', '--relate', 'W1']]) {
    const r = await cli(...args);
    assert.equal(r.code, 1, args.join(' '));
    assert.match(r.err, /audit\/W1 waits on your reply to the owner: pass --reply-on/, args.join(' '));
  }
  // The orchestrator's message on the card since the owner's ends the wait, before the board's list catches up.
  assert.equal((await cli('thread', 'audit/W1', '--text', 'Answered.')).code, 0);
  assert.equal((await cli('item', 'set', 'audit/W2', '--relate', 'W1')).code, 0);
  assert.deepEqual(thread('W1').slice(-2).map(said), ['Answered.', 'related audit/W2']);
});

test('--reply-on with no linked card awaiting a reply is refused, as it would write nowhere', async () => {
  card('Q1'); card('Q2');
  const r = await cli('item', 'set', 'audit/Q2', '--relate', 'Q1', '--reply-on', 'Hi');
  assert.equal(r.code, 1);
  assert.match(r.err, /--reply-on writes your reply on a linked card the owner waits on, and none of the cards linked does/);
  // A link onto a card nobody awaits is as before.
  assert.equal((await cli('item', 'set', 'audit/Q2', '--relate', 'Q1')).code, 0);
  assert.deepEqual(thread('Q1').map(said), ['related audit/Q2']);
});

// [A task nobody asked for by hand arrives in Todo as Triaging](../docs/adr/2026-12-18-1430-a-task-nobody-asked-for-by-hand-arrives-in-todo-as-triaging.md):
// the owner can open a Triaging task, so its lines on the other cards post as it is filed, and triage repeats none.
test("a land's fix reads Filed on the task that was landing and Related to on another, as it is filed", async () => {
  process.env.HOME = home;
  card('F1'); card('F2');
  const { key } = await asActor({ role: 'orchestrator' }, () => store.askItem(site('audit'), 'audit', { text: 'Fix main', by: 'land', source: 'F1', relate: 'F2' }));
  const child = key.split('/')[1];
  const posted = () => [thread('F1'), thread('F2'), thread(child)].map((m) => m.map(said));
  const want = [[`filed audit/${child}`], [`related audit/${child}`], ['related audit/F2']];
  assert.deepEqual(posted(), want);
  assert.equal((await cli('item', 'triage', key, '--title', 'fix: main', '--phase', 'discussing')).code, 0);
  assert.deepEqual(posted(), want);
});

test("thread, reply and item text naming a T-<n> this board hasn't made yet is refused, until item add makes it", async () => {
  card('N1');
  const next = Number(/T-(\d+)/.exec(await add('--parent', 'N1'))[1]) + 1;
  for (const args of [['thread', 'audit/N1', '--text', `Filed it as T-${next}.`], ['reply', 'audit/N1', '--text', `See audit/T-${next + 3}.`]]) {
    const r = await cli(...args);
    assert.equal(r.code, 1, args.join(' '));
    assert.match(r.err, /T-\d+ doesn't exist yet: file it first and name the key item add printed/);
  }
  // The owner's quoted words and the cards that exist are fine.
  assert.equal((await cli('thread', 'audit/N1', '--text', `You said "T-${next}", and T-${next - 1} has it.`)).code, 0);
  const made = await add('--parent', 'N1');
  assert.equal(made, `T-${next}`);
  assert.equal((await cli('thread', 'audit/N1', '--text', `Filed it as T-${next}.`)).code, 0);
});
