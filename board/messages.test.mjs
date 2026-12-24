// [Each message keeps one stored state until it is answered](../docs/adr/2026-12-23-2345-each-message-keeps-one-stored-state-until-it-is-answered.md)
// The owner's message reads thinking… from the orchestrator's read until it is answered, and one record says so to its
// footer, its reply wait, the topic and a handoff's list, so all four end together.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { addEvents, at, boardTurn, home, itemOf, onHome, question, read, site, write } from './board-fixture.mjs';
import { ORCHESTRATOR, asActor, stampEnv } from './actor.mjs';
import { orchestratorWaits } from './domain.mjs';
import { ANSWERS, ENDS, TAKES, effectOf, recordOf } from './message-state.mjs';
import { refuseUnreadEdit } from './cards.mjs';
import { handOver, unansweredOn } from './messages.mjs';
import { MIGRATIONS } from './migrations.mjs';
import { builtBoard } from './snapshot.mjs';
import { topicAfter, unansweredTopic } from './topic.mjs';

const orch = (...p) => site('orch', 'data', ...p);
const SINCE = '2026-10-24T00:00:00.000Z';
const PLANNER = stampEnv('planner', { key: 'w/A1', agent: 'grill', label: 'Grill planner' });
const run = async (args, env) => { const r = await boardTurn([...args, '--site', 'orch'], env); assert.equal(r.code, 0, r.err); return r; };
const ok = (...args) => run(args);
const message = (id, key = 'w/A1', more = {}) => addEvents({ id, ts: new Date().toISOString(), kind: 'item-message', data: { key, text: `Message ${id}`, ...more } });
const stored = (id) => read(orch('messages.json')).messages[id];

// The orch board once its messages' states are stored, read in this process under the test's HOME.
function start(t) {
  onHome(t);
  write(orch('delivered.json'), { since: SINCE, events: {} });
  write(orch('messages.json'), { since: SINCE, messages: {} });
}
// What each reader of message id's state says of it: its footer, whether its card's reply wait is open and read, whether
// its card is the topic, and whether a handoff lists it.
async function readers(id, key = 'w/A1') {
  const built = await builtBoard(site('orch'));
  const wait = orchestratorWaits(built).find((w) => w.key === key && w.kind === 'reply');
  return {
    footer: built.threadViews[key].find((m) => m.eventId === id).state,
    wait: wait ? (wait.picked ? 'read' : 'unread') : null,
    topic: (await unansweredTopic(site('orch')))?.key === key,
    handoff: (await unansweredOn(site('orch'), key, itemOf(key.split('/')[1]))).some((m) => m.id === id),
  };
}
const THINKING = { footer: 'working', wait: 'read', topic: true, handoff: true };
const ANSWERED = { footer: 'answered', wait: null, topic: false, handoff: false };

// A command whose own test covers what it writes, as runCommand ends it on w/A1.
const ran = (name, flags = {}) => asActor(ORCHESTRATOR, () => topicAfter(site('orch'), name, ['w/A1'], flags, ['w/A1'], new Date().toISOString()));
const file = (name, value) => { const f = path.join(home, name); write(f, value); return f; };

test('a read message keeps thinking… through every command that says nothing to the owner', async (t) => {
  start(t);
  message('m1');
  assert.deepEqual(await readers('m1'), { footer: 'waiting', wait: 'unread', topic: false, handoff: true });
  await ok('inbox', 'read');
  assert.deepEqual(await readers('m1'), THINKING);
  const silent = {
    'item set': () => ok('item', 'set', 'w/A1', '--tag', 'ui'),
    'item set --working ""': () => ok('item', 'set', 'w/A1', '--working', ''),
    'item notes': () => ok('item', 'notes', 'w/A1', '--heading', 'Findings', '--file', file('n.md', 'What I found.')),
    'builder verified': () => ran('builder verified'),
    'builder defer': () => ran('builder defer'),
    'item set --done': () => ran('item set', { done: true }),
    'a ticket made': () => ran('item ticket'),
    "a planner's line": () => run(['thread', 'w/A1', '--text', 'Asked two questions.'], PLANNER),
    "a planner's question": () => run(['question', 'add', '--file', file('q.json', question('q7'))], PLANNER),
  };
  for (const [what, act] of Object.entries(silent)) {
    await act();
    assert.deepEqual(await readers('m1'), THINKING, what);
  }
});

test('its answer ends the footer, the reply wait, the topic and the handoff list together', async (t) => {
  start(t);
  const answers = {
    thread: () => ok('thread', 'w/A1', '--text', 'Blue it is.'),
    reply: (id) => ok('reply', id, '--text', 'Blue it is.'),
    'question add': () => ok('question', 'add', '--file', file('q.json', question('q1'))),
    'item set': () => ran('item set', { phase: 'ready', text: 'Checked against the board.' }),
    'item brief': () => ran('item brief'),
    'builder answer': () => ran('builder answer'),
    'builder resume': () => ran('builder resume'),
  };
  for (const [n, [what, act]] of Object.entries(answers).entries()) {
    const id = `m${n}`;
    message(id);
    await ok('inbox', 'read');
    assert.deepEqual(await readers(id), THINKING, `before ${what}`);
    await act(id);
    assert.deepEqual(await readers(id), { ...ANSWERED, footer: what === 'reply' ? 'replied' : 'answered' }, what);
    assert.equal(stored(id).answered.by, what);
  }
});

test("a planner's read of the task leaves the owner's message unread, and the orchestrator's reads it", async (t) => {
  start(t);
  message('m1');
  assert.match((await run(['item', 'thread', 'w/A1'], PLANNER)).out, /Message m1/);
  assert.equal(stored('m1'), undefined);
  assert.equal((await readers('m1')).footer, 'waiting');
  await ok('item', 'thread', 'w/A1');
  assert.deepEqual(await readers('m1'), THINKING, 'read, and its task taken with it');
});

test('of two tasks read together the second waits, then takes its place at its turn, a wake between them or not', async (t) => {
  start(t);
  message('m1');
  message('n1', 'w/ENG-1');
  await ok('inbox', 'read');
  assert.deepEqual(await readers('m1'), THINKING);
  assert.equal((await readers('n1', 'w/ENG-1')).footer, 'waiting');
  // A wake since the read begins another turn.
  write(orch('watcher.json'), { since: new Date().toISOString(), last_wake: new Date(Date.now() + 1).toISOString() });
  const before = new Date().toISOString();
  await ok('thread', 'w/A1', '--text', 'Done.');
  assert.deepEqual(await readers('m1'), ANSWERED);
  assert.deepEqual(await readers('n1', 'w/ENG-1'), THINKING);
  assert.ok(stored('n1').taken >= before, 'it draws where it was taken up');
});

test('a new ask sorted with nothing said still reads thinking…, and folding it into another task ends it', async (t) => {
  start(t);
  const wave = at('waves', 'w', 'wave.json');
  const ask = async (id, card) => {
    addEvents({ id, ts: new Date().toISOString(), kind: 'ask', data: { text: 'Make it blue' } });
    write(wave, { ...read(wave), items: [...read(wave).items, { id: card, title: 'Make it blue', from_ask: id, lane: 'todo', created: new Date().toISOString() }] });
    await ok('inbox', 'read');
  };
  await ask('a1', 'T-1');
  await ok('item', 'triage', 'w/T-1', '--title', 'fix: blue', '--phase', 'discussing');
  const { footer, topic, handoff } = await readers('a1', 'w/T-1');
  assert.deepEqual({ footer, topic, handoff }, { footer: 'working', topic: true, handoff: true });
  await ok('thread', 'w/T-1', '--text', 'Sorted: it needs a blue.');
  assert.equal((await readers('a1', 'w/T-1')).footer, 'answered');

  await ask('a2', 'T-2');
  await ok('item', 'triage', 'w/T-2', '--fold-into', 'w/A1');
  assert.deepEqual(await readers('a2'), { ...ANSWERED, topic: true }, 'the task it joined is the topic now');
});

test('a reply answers the message it names alone, and the other keeps the topic; a line answers both', async (t) => {
  start(t);
  message('m1');
  message('m2');
  await ok('inbox', 'read');
  await ok('reply', 'm1', '--text', 'Blue.');
  assert.equal((await readers('m1')).footer, 'replied');
  assert.deepEqual(await readers('m2'), THINKING);
  await ok('thread', 'w/A1', '--text', 'And that too.');
  assert.deepEqual(await readers('m2'), ANSWERED);
});

test('a message on a task that closed since still holds the topic until it is answered', async (t) => {
  start(t);
  message('m1');
  await ok('inbox', 'read');
  const wave = read(at('waves', 'w', 'wave.json'));
  Object.assign(wave.items.find((i) => i.id === 'A1'), { lane: 'done', closed_at: new Date(Date.now() - 60000).toISOString() });
  write(at('waves', 'w', 'wave.json'), wave);
  assert.equal((await unansweredTopic(site('orch')))?.key, 'w/A1');
  await ok('thread', 'w/A1', '--text', 'It landed with it.');
  assert.equal(await unansweredTopic(site('orch')), null);
});

test('a message written after the answering command began is not answered by it', async (t) => {
  start(t);
  message('m1');
  await ok('inbox', 'read');
  const began = new Date(Date.parse(stored('m1').read) - 1).toISOString();
  await asActor(ORCHESTRATOR, () => topicAfter(site('orch'), 'thread', ['w/A1'], {}, ['w/A1'], began));
  assert.equal(stored('m1').answered, null);
});

test('a read drops the records of messages whose task or event left the board', async (t) => {
  start(t);
  message('m1');
  await ok('inbox', 'read');
  const file = read(orch('messages.json'));
  write(orch('messages.json'), { ...file, messages: { ...file.messages, gone: { read: SINCE, taken: null, answered: null } } });
  message('m2');
  await ok('inbox', 'read');
  assert.deepEqual(Object.keys(read(orch('messages.json')).messages), ['m1', 'm2']);
});

test('what each command does to its card’s messages', () => {
  const table = [
    ['thread', {}, ANSWERS], ['reply', {}, ANSWERS], ['reply', { 'no-reply': true }, ENDS], ['item brief', {}, ANSWERS], ['question add', {}, ANSWERS],
    ['question resolve', {}, TAKES], ['question resolve', { close: true }, ANSWERS],
    ['item set', {}, TAKES], ['item set', { text: 'Ready.' }, ANSWERS], ['item set', { done: true }, ENDS], ['item set', { working: '' }, ENDS], ['item set', { working: 'Reading' }, TAKES],
    ['item reopen', {}, TAKES], ['item reopen', { text: 'Broken.' }, ANSWERS], ['item review', {}, TAKES],
    ['builder answer', {}, ANSWERS], ['builder resume', {}, ANSWERS], ['builder verified', {}, ENDS], ['item notes', {}, TAKES], ['item add', {}, TAKES],
  ];
  for (const [name, flags, effect] of table) assert.equal(effectOf(name, flags), effect, `${name} ${JSON.stringify(flags)}`);
});

test('a message read with no record was answered, and one not read has none', () => {
  assert.deepEqual(recordOf({}, { since: SINCE, events: { e: SINCE } }, 'e').answered, { at: SINCE, by: null }, 'read with no record: answered');
  assert.equal(recordOf({}, { since: SINCE, events: {} }, 'e').read, null);
});

test("the fill leaves each thread's drawn states as they were, answers nothing again, and runs once", async (t) => {
  onHome(t);
  const ts = (minute) => new Date(Date.parse('2026-12-20T10:00:00.000Z') + minute * 60000).toISOString();
  const said = (id, minute, key, more = {}) => ({ id, ts: ts(minute), kind: 'item-message', data: { key, text: id, ...more } });
  addEvents(
    said('before', 0, 'w/A1'), said('lined', 10, 'w/A1'), said('replied', 11, 'w/A1'), said('open', 20, 'w/A1'), said('unread', 25, 'w/A1'), said('slack', 20, 'w/A1', { slack: { by: 'pete', ts: '1', channel: 'C1' } }),
    said('acted', 10, 'w/ENG-1'), said('marked', 30, 'w/ENG-1'),
    { id: 'sorted', ts: ts(12), kind: 'ask', data: { text: 'Sorted' } }, { id: 'fresh', ts: ts(26), kind: 'ask', data: { text: 'Fresh' } },
  );
  const wave = at('waves', 'w', 'wave.json');
  write(wave, { ...read(wave), items: [...read(wave).items,
    { id: 'T-1', title: 'Sorted', from_ask: 'sorted', lane: 'todo', phase: 'discussing', created: ts(12) },
    { id: 'T-2', title: 'Fresh', from_ask: 'fresh', lane: 'todo', created: ts(26) }] });
  write(orch('delivered.json'), { since: ts(5), events: { lined: ts(11), replied: ts(12), open: ts(21), slack: ts(21), acted: ts(11), sorted: ts(13), fresh: ts(27) }, taken: { lined: ts(12), open: ts(22), fresh: null } });
  write(orch('working.json'), { events: { open: ts(21), marked: ts(31), fresh: ts(27) } });
  write(orch('acted-on.json'), { cards: { 'w/ENG-1': ts(15) } });
  write(orch('threads', 'w__A1.jsonl'), `${JSON.stringify({ ts: ts(13), who: 'claude', text: 'Blue.', actor: ORCHESTRATOR })}\n`);
  write(orch('replies', 'replied.md'), 'Yes.');
  write(orch('topic.json'), { key: 'w/A1', since: ts(22) });

  const views = async () => Object.values((await builtBoard(site('orch'))).threadViews).flat().filter((m) => m.eventId);
  const drawn = async () => Object.fromEntries((await views()).map((m) => [m.eventId, [m.state, m.since]]));
  const runs = (id) => MIGRATIONS.find((m) => m.id === id).run({ site: site('orch') });
  const migrate = () => runs('stored-messages');
  assert.deepEqual(await runs('working-to-delivered'), ['delivered.json: stamped 1 event marked working']);
  assert.deepEqual([read(orch('delivered.json')).events.marked, read(orch('delivered.json')).events.open], [ts(31), ts(21)]);
  const before = await drawn();
  assert.deepEqual(['before', 'lined', 'replied', 'open', 'unread', 'acted', 'marked', 'sorted', 'fresh'].map((id) => before[id][0]),
    ['answered', 'answered', 'replied', 'working', 'waiting', 'answered', 'waiting', 'answered', 'waiting']);
  assert.deepEqual(await migrate(), ['messages.json: stored 3 messages read and not answered']);
  assert.deepEqual(await drawn(), before);
  assert.deepEqual(['open', 'marked', 'fresh'].map((id) => stored(id).answered), [null, null, null]);
  const file = fs.readFileSync(orch('messages.json'), 'utf8');
  await migrate();
  assert.equal(fs.readFileSync(orch('messages.json'), 'utf8'), file);

  assert.deepEqual(await runs('drop-working'), ['working.json: removed', 'delivered.json: dropped taken']);
  assert.equal(fs.existsSync(orch('working.json')), false);
  assert.deepEqual(await drawn(), before);
  const placed = Object.fromEntries((await views()).map((m) => [m.eventId, m.placed]));
  assert.deepEqual([placed.lined, placed.open, placed.marked, placed.replied], [ts(12), ts(22), ts(31), ts(12)], 'each where it was taken up, else handed over');
  assert.deepEqual(await runs('drop-working'), []);
});

// docs/adr/2026-11-12-1300-sorting-an-ask-refuses-an-edit-the-orchestrator-hasnt-read.md
test("an edited ask's old mark becomes when its text was read, so a read edit sorts and an unread one is still refused", async (t) => {
  start(t);
  const ts = (minute) => new Date(Date.parse('2026-12-20T10:00:00.000Z') + minute * 60000).toISOString();
  for (const id of ['seen', 'missed', 'plain']) addEvents({ id, ts: ts(0), kind: 'ask', data: { text: id } });
  for (const id of ['seen', 'missed']) addEvents({ id: `${id}-edit`, ts: ts(5), kind: 'ask-edited', data: { id, text: `${id}, edited` } });
  write(orch('delivered.json'), { since: ts(-1), events: { seen: ts(1), missed: ts(1), plain: ts(1) } });
  write(orch('working.json'), { events: { seen: ts(6), missed: ts(1), plain: ts(1) } });
  await MIGRATIONS.find((m) => m.id === 'drop-working').run({ site: site('orch') });
  assert.deepEqual([stored('seen'), stored('plain')], [{ read: ts(1), taken: null, answered: { at: ts(1), by: null }, text_read: ts(6) }, undefined]);
  await refuseUnreadEdit(site('orch'), 'seen');
  await assert.rejects(refuseUnreadEdit(site('orch'), 'missed'), /missed, edited/);
  await refuseUnreadEdit(site('orch'), 'missed');
});

test('an unread ask whose edit a refusal printed is still unread, and its read keeps when the text was', async (t) => {
  start(t);
  addEvents({ id: 'a7', ts: new Date().toISOString(), kind: 'ask', data: { text: 'Seven' } });
  addEvents({ id: 'x7', ts: new Date().toISOString(), kind: 'ask-edited', data: { id: 'a7', text: 'Seven, edited' } });
  await assert.rejects(refuseUnreadEdit(site('orch'), 'a7'), /Seven, edited/);
  const { text_read: printed, ...state } = stored('a7');
  assert.ok(printed);
  assert.deepEqual(state, { read: null, taken: null, answered: null });
  await handOver(site('orch'), ['a7']);
  assert.ok(stored('a7').read);
  assert.deepEqual([stored('a7').answered, stored('a7').text_read], [null, printed]);
});
