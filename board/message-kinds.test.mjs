// [Every message in a thread keeps its state in one record](../docs/adr/2026-12-24-0040-every-message-in-a-thread-keeps-its-state-in-one-record.md)
// The owner's taps and submitted answers, an agent's ask and words from Slack, Linear and GitHub keep their state in the
// record typed messages do, each kind ended by its own rule: any command of the orchestrator's on its card, or the reply
// to it alone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { addEvents, at, boardTurn, lines, onHome, question, read, site, write } from './board-fixture.mjs';
import { ORCHESTRATOR, asActor, stampEnv } from './actor.mjs';
import { replyFirst } from './cards.mjs';
import { ACT, REPLY, WORDS, askedRun, endsOn, recordOf } from './message-state.mjs';
import { handOver } from './messages.mjs';
import { MIGRATIONS } from './migrations.mjs';
import { builtBoard } from './snapshot.mjs';
import { topicAfter } from './topic.mjs';

const orch = (...p) => site('orch', 'data', ...p);
const SINCE = '2026-10-24T00:00:00.000Z';
const PLANNER = stampEnv('planner', { key: 'w/A1', agent: 'grill', label: 'Grill planner' });
const now = () => new Date().toISOString();
const run = async (args, env) => { const r = await boardTurn([...args, '--site', 'orch'], env); assert.equal(r.code, 0, r.err); return r; };
const ok = (...args) => run(args);
const stored = (id) => read(orch('messages.json')).messages[id];
const topic = () => (fs.existsSync(orch('topic.json')) ? read(orch('topic.json')) : {});
const footer = async (id, key = 'w/A1') => (await builtBoard(site('orch'))).threadViews[key].flatMap((m) => m.answers || [m]).find((m) => m.eventId === id).state;
// The event sent and handed over, as the watcher does.
const handed = async (...events) => { addEvents(...events.map((e) => ({ ts: now(), ...e }))); await handOver(site('orch'), events.map((e) => e.id)); };
const tap = (id, kind = 'grill-more', data = {}) => ({ id, kind, data: { key: 'w/A1', ...data } });
const slack = (id, more = {}) => ({ id, kind: 'item-message', data: { key: 'w/A1', text: 'Any news?', slack: { by: 'pete', link: 'https://a.slack.com/x', thread: { channel: 'C1', thread_ts: '1.0' } }, ...more } });
// The command name as actor ended it on w/A1, which its own test covers.
const ran = (name, flags = {}, actor = ORCHESTRATOR) => asActor(actor, () => topicAfter(site('orch'), name, ['w/A1'], flags, ['w/A1'], now()));

function start(t) {
  onHome(t);
  write(orch('delivered.json'), { since: SINCE, events: {} });
  write(orch('messages.json'), { since: SINCE, messages: {} });
}

test('what ends each kind of message', () => {
  const ends = (kind, data = {}, ts = '2026-12-24T00:00:00.000Z') => endsOn({ id: 'e', ts, kind, data });
  const table = [
    [WORDS, 'item-message', { key: 'w/A1', intent: 'reply' }], [WORDS, 'ask', { request: 'grill' }],
    [ACT, 'item-message', { key: 'w/A1', intent: 'build' }], [ACT, 'grill-more'], [ACT, 'prototype-request'], [ACT, 'visual-request'], [ACT, 'reask-request'], [ACT, 'skill-run'],
    [ACT, 'ask', { asked: { by: 'orchestrator' } }],
    [ACT, 'item-message', { key: 'w/A1', linear: { by: 'Ann', issue: 'ENG-1' } }], [ACT, 'item-message', { key: 'w/A1', github: { by: 'ann' } }],
    [REPLY, 'item-message', { key: 'w/A1', slack: { by: 'pete' } }], [REPLY, 'ask', { routed: { via: 'slack', slack: { channel: 'C1', thread_ts: '1.0' } } }],
    [REPLY, 'owner-answer', { id: 'q1' }], [null, 'card-bump', { key: 'w/A1' }], [null, 'script-run', { key: 'w/A1' }],
  ];
  for (const [rule, kind, data] of table) assert.equal(ends(kind, data), rule, `${kind} ${JSON.stringify(data)}`);
  assert.equal(ends('owner-answer', { id: 'q1' }, '2026-12-01T00:00:00.000Z'), ACT, 'an answer from before every submission waited on a reply');
});

test('a message read with no record was answered, but one only its reply ends is still owed it', () => {
  const delivered = { since: SINCE, events: { e: SINCE } };
  assert.deepEqual(recordOf({}, delivered, 'e', ACT).answered, { at: SINCE, by: null });
  assert.deepEqual(recordOf({}, delivered, 'e', REPLY), { read: SINCE, taken: null, answered: null });
});

test('the run each tap asks for', () => {
  const asks = (kind, data = {}) => askedRun({ id: 'e', ts: SINCE, kind, data });
  assert.deepEqual(['grill-more', 'prototype-request', 'visual-request', 'review-request', 'skill-run', 'mark-ready'].map((k) => asks(k)), ['grill', 'prototype', 'visual', 'reader', null, null]);
  assert.deepEqual([asks('item-message', { intent: 'build' }), asks('ask', { asked: { by: 'orchestrator' }, request: 'reader' })], ['build', 'reader']);
  assert.deepEqual([asks('item-message', { text: 'Hi' }), asks('ask', { request: 'grill' })], [null, null], 'typed words end at an answer alone');
});

test("a tap reads thinking… past a planner's commands and lines, and ends at any command of the orchestrator's on its card", async (t) => {
  start(t);
  await handed(tap('g1'));
  await ok('inbox', 'read', 'w/A1');
  assert.equal(await footer('g1'), 'working', 'the orchestrator reads its card, which acts on nothing');
  await run(['thread', 'w/A1', '--text', 'Asked two questions.'], PLANNER);
  await run(['item', 'set', 'w/A1', '--tag', 'api'], PLANNER);
  assert.equal(await footer('g1'), 'working');
  assert.equal(stored('g1').answered, null);
  await ok('item', 'set', 'w/A1', '--tag', 'ui');
  assert.equal(await footer('g1'), 'answered');
  assert.equal(stored('g1').answered.by, 'item set');
});

test('a tap ends when the run it asked for starts, whoever starts it, and at no other', async (t) => {
  start(t);
  const planner = { role: 'planner', run: { key: 'w/A1', agent: 'grill', label: 'Grill planner' } };
  await handed(tap('g1'), tap('p1', 'prototype-request'), { id: 'b1', kind: 'item-message', data: { key: 'w/A1', text: 'Go', intent: 'build' } });
  await ran('builder start', { kind: 'grill', dispatch: true }, planner);
  assert.equal(stored('g1').answered, null, 'a dispatch only opens its record');
  await ran('builder start', { kind: 'grill', agent: 'grill' }, planner);
  assert.equal(stored('g1').answered.by, 'builder start');
  assert.deepEqual([stored('p1').answered, stored('b1').answered], [null, null]);
  await ran('builder start', { kind: 'helper', agent: 'tests' }, planner);
  assert.equal(stored('b1').answered, null, 'a helper is no build');
  await ran('builder start', { kind: 'build' }, { role: 'builder', run: { key: 'w/A1', agent: 'main', label: 'Builder' } });
  assert.equal(stored('b1').answered.by, 'builder start');
  assert.equal(stored('p1').answered, null);

  // A tap the orchestrator never read ends with its run too; the owner's words with a Start still wait to be read.
  addEvents({ ...tap('g2'), ts: now() }, { id: 'b2', ts: now(), kind: 'item-message', data: { key: 'w/A1', text: 'Go', intent: 'build' } });
  await ran('builder start', { kind: 'grill', agent: 'grill' }, planner);
  await ran('builder start', { kind: 'build' }, planner);
  assert.equal(await footer('g2'), 'answered');
  assert.equal(await footer('b2'), 'waiting');
});

test('submitted answers end only at the reply under them, which ends the whole submission', async (t) => {
  start(t);
  write(orch('owner.json'), { topics: [], items: [question('q1'), question('q2')] });
  const ts = now();
  await handed({ id: 'o1', ts, kind: 'owner-answer', data: { id: 'q1', choice: 'A' } }, { id: 'o2', ts, kind: 'owner-answer', data: { id: 'q2', choice: 'B' } });
  await ok('item', 'set', 'w/A1', '--tag', 'ui');
  await ran('thread');
  assert.deepEqual([stored('o1').answered, stored('o2').answered], [null, null], 'a command and a line answer neither');
  assert.equal(await footer('o1'), 'waiting');
  await ok('reply', 'o1', '--text', 'Going with both.');
  assert.deepEqual([stored('o1').answered.by, stored('o2').answered.by], ['reply', 'reply']);
  assert.equal(await footer('o2'), 'replied');
});

test('a Slack message ends at its own reply or no-reply mark, and a Linear one at any line', async (t) => {
  start(t);
  await handed(slack('s1'), { id: 'l1', kind: 'item-message', data: { key: 'w/A1', text: 'kickflip, any news?', linear: { by: 'Ann', link: 'https://linear.app/x', issue: 'ENG-1' } } });
  await ok('item', 'set', 'w/A1', '--tag', 'ui');
  assert.deepEqual([await footer('s1'), await footer('l1')], ['working', 'answered']);
  await ran('thread');
  assert.equal(stored('s1').answered, null);
  await ok('reply', 's1', '--no-reply');
  assert.equal(await footer('s1'), 'answered');
});

test("a link's --reply-on answers the typed messages and taps on the card it replies on, as a line there does", async (t) => {
  start(t);
  await handed({ id: 'm1', kind: 'item-message', data: { key: 'w/A1', text: 'Is it filed?' } }, tap('g1'), slack('s1'));
  const { ts } = lines(orch('events.jsonl')).find((e) => e.id === 'm1');
  write(orch('orchestrator-waits.json'), { waits: [{ key: 'w/A1', kind: 'reply', since: ts }] });
  await (await replyFirst(site('orch'), ['w/A1'], 'Filed it as a follow-up.'))();
  assert.deepEqual([stored('m1').answered.by, stored('g1').answered.by, stored('s1').answered], ['reply-on', 'reply-on', null]);
});

test('a command takes up every tap, answer and outside message on its card, where the thread draws them', async (t) => {
  start(t);
  await handed(tap('g1'), slack('s1'));
  assert.deepEqual([stored('g1').taken, stored('s1').taken], [null, null]);
  const before = now();
  await run(['item', 'set', 'w/A1', '--tag', 'api'], PLANNER);
  assert.equal(stored('s1').taken, null, "a planner's takes up none");
  await ok('item', 'set', 'w/A1', '--tag', 'ui');
  for (const id of ['g1', 's1']) assert.ok(stored(id).taken >= before, id);
  assert.equal('taken' in read(orch('delivered.json')), false, 'the older stamp is kept no more');
});

test("the orchestrator's item thread takes its task when it handed the owner's words over, and never otherwise", async (t) => {
  start(t);
  await ok('item', 'thread', 'w/A1');
  assert.deepEqual(topic(), {}, 'nothing handed over');
  addEvents({ id: 'm1', ts: now(), kind: 'item-message', data: { key: 'w/A1', text: 'First' } });
  await run(['item', 'thread', 'w/A1'], PLANNER);
  assert.deepEqual(topic(), {}, "a planner's read hands nothing over");
  await ok('item', 'thread', 'w/A1');
  assert.equal(topic().key, 'w/A1');
  assert.equal(await footer('m1'), 'working');
  const held = topic();
  addEvents({ id: 'n1', ts: now(), kind: 'item-message', data: { key: 'w/ENG-1', text: 'Elsewhere' } });
  await ok('item', 'thread', 'w/ENG-1');
  assert.deepEqual(topic(), held, 'a look at another task leaves the one it works on');
  await ok('thread', 'w/A1', '--text', 'Done.');
  assert.equal(topic().key, 'w/ENG-1', 'whose words then have their turn');
  await ok('thread', 'w/ENG-1', '--text', 'Waiting on a test.', '--keep');
  addEvents({ id: 'n2', ts: now(), kind: 'item-message', data: { key: 'w/ENG-1', text: 'And?' } });
  await ok('item', 'thread', 'w/ENG-1');
  assert.equal(topic().kept, undefined, 'new words on a kept task owe an answer again');
});

test("the second fill leaves each kind's drawn state and place as they were, and runs once", async (t) => {
  onHome(t);
  const ts = (minute) => new Date(Date.parse('2026-12-20T10:00:00.000Z') + minute * 60000).toISOString();
  write(orch('owner.json'), { topics: [], items: [question('q1'), question('q2')] });
  addEvents(
    { ...tap('early'), ts: ts(0) }, { ...tap('done'), ts: ts(6) }, { ...slack('replied'), ts: ts(7) }, { ...slack('marked'), ts: ts(8) }, { ...slack('owed'), ts: ts(9) },
    { ...tap('open', 'prototype-request'), ts: ts(20) }, { ...tap('unread', 'visual-request'), ts: ts(25) },
    { id: 'a1', ts: ts(10), kind: 'owner-answer', data: { id: 'q1', choice: 'A' } }, { id: 'a2', ts: ts(11), kind: 'owner-answer', data: { id: 'q2', choice: 'A' } },
    { id: 'm1', ts: ts(21), kind: 'item-message', data: { key: 'w/A1', text: 'Typed' } },
  );
  const wave = read(at('waves', 'w', 'wave.json'));
  wave.items.find((i) => i.id === 'A1').no_reply = { marked: ts(14) };
  write(at('waves', 'w', 'wave.json'), wave);
  const events = Object.fromEntries(['done', 'replied', 'marked', 'owed', 'open', 'a1', 'a2', 'm1'].map((id, i) => [id, ts(['open', 'm1'].includes(id) ? 22 : 12 + i / 10)]));
  write(orch('delivered.json'), { since: ts(5), events, taken: { done: ts(13), owed: ts(14), a1: ts(14), open: null } });
  write(orch('acted-on.json'), { cards: { 'w/A1': ts(15) } });
  write(orch('replies', 'replied.md'), 'Soon.');
  write(orch('replies', 'a1.md'), 'Both.');
  // The first fill ran, before the board kept these kinds.
  write(orch('messages.json'), { since: ts(5), messages: { m1: { read: ts(22), taken: null, answered: { at: ts(23), by: 'thread' } } } });

  const drawn = async (messages) => {
    const built = await builtBoard(site('orch'));
    return Object.fromEntries((messages ?? built.threadViews['w/A1']).filter((m) => m.eventId).map((m) => [m.eventId, [m.state, m.placed]]));
  };
  const file = read(orch('messages.json'));
  write(orch('messages.json'), { messages: {} });
  const { m1: _, ...before } = await drawn();
  write(orch('messages.json'), file);
  assert.deepEqual(Object.fromEntries(Object.entries(before).map(([id, [state]]) => [id, state])),
    { early: 'answered', done: 'answered', replied: 'replied', marked: 'answered', owed: 'waiting', a1: 'replied', a2: 'waiting', open: 'waiting', unread: 'waiting' });
  const migrate = () => MIGRATIONS.find((m) => m.id === 'stored-kinds').run({ site: site('orch') });
  await migrate();
  const { m1, ...after } = await drawn();
  const states = (all) => Object.fromEntries(Object.entries(all).map(([id, [state]]) => [id, state]));
  assert.deepEqual(states(after), states(before));
  assert.equal(m1[0], 'answered', 'a message with its record keeps it');
  assert.equal(stored('open').answered, null);
  const kept = fs.readFileSync(orch('messages.json'), 'utf8');
  await migrate();
  assert.equal(fs.readFileSync(orch('messages.json'), 'utf8'), kept);

  // delivered.json's taken goes last, and each message draws where it was taken up, with a record or none.
  assert.deepEqual(await MIGRATIONS.find((m) => m.id === 'drop-working').run({ site: site('orch') }), ['delivered.json: dropped taken']);
  assert.equal(read(orch('delivered.json')).taken, undefined);
  const { m1: _m1, ...last } = await drawn();
  assert.deepEqual(states(last), states(before));
  assert.deepEqual(['done', 'owed', 'a1'].map((id) => last[id][1]), [ts(13), ts(14), ts(14)]);
});
