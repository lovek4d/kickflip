// docs/adr/2026-11-15-1700-a-card-reads-thinking-from-its-events-delivery-until-the-orchestrator-writes.md
// docs/adr/2026-12-14-2330-the-orchestrator-works-on-one-topic-and-its-line-releases-it.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildBoard, orchestratorWaits, ownerWordEnds, threadOf } from './domain.mjs';

const at = (minute) => `2026-11-15T10:${String(minute).padStart(2, '0')}:00.000Z`;
// The board keeps delivery stamps from minute 1: a message sent before then counts as handed when it was sent.
const stamps = (events = {}) => ({ since: at(1), events });
// The orchestrator took w/A1 as its topic at 7, in the turn its watcher's wake began at 6.
const onA1 = { key: 'w/A1', since: at(7) };
const turn = { pid: 1, since: at(5), woke_at: at(6), exited_at: at(6) };
const built = ({ items = [card()], events = [], threads = {}, owner = {}, delivered = stamps(), actedOn = {}, watcher = turn, topic = null }) => buildBoard({ now: Date.parse(at(59)), owner, events, threads, working: {}, delivered, actedOn, watcher, topic,
  files: [{ slug: 'w', agents: {}, itemFile: { internal: true, items } }] });
const card = (item = {}) => ({ id: 'A1', title: 'One', created: at(0), phase: 'discussing', lane: 'todo', waits_on_owner: { on: 'implement', at: at(0), phase: 'discussing', lane: 'todo' }, ...item });
const said = (minute, id = `m${minute}`) => ({ id, ts: at(minute), kind: 'item-message', data: { key: 'w/A1', text: 'One more thing' }, reply: null });
const line = (minute, rest = {}) => ({ ts: at(minute), who: 'claude', text: 'On it.', ...rest });
const stateOf = (snapshot, id) => built(snapshot).threadViews['w/A1'].find((m) => m.eventId === id)?.state;
const replyWaits = (snapshot) => orchestratorWaits(built(snapshot)).filter((w) => w.kind === 'reply').map(({ since, picked }) => [since, picked]);
const cardOf = (snapshot) => built(snapshot).items.find((i) => i.key === 'w/A1');

test("a line the orchestrator wrote before the owner's message reached it doesn't answer the message", () => {
  // Sent at 5, the orchestrator's line at 6, handed over at 7: the line answers nothing, and the message reads thinking on the topic.
  assert.equal(stateOf({ events: [said(5)], threads: { 'w/A1': [line(6)] }, delivered: stamps({ m5: at(7) }), topic: onA1 }, 'm5'), 'working');
  // A line after the handover answers it.
  assert.equal(stateOf({ events: [said(5)], threads: { 'w/A1': [line(8)] }, delivered: stamps({ m5: at(7) }) }, 'm5'), 'answered');
  // Not handed over yet: waiting, whatever the orchestrator writes meanwhile.
  assert.equal(stateOf({ events: [said(5)], threads: { 'w/A1': [line(6)] }, topic: onA1 }, 'm5'), 'waiting');
  // A message from before the board kept stamps is answered by any later line, as before.
  assert.equal(stateOf({ events: [said(0)], threads: { 'w/A1': [line(6)] } }, 'm0'), 'answered');
  assert.equal(stateOf({ events: [said(0)], threads: { 'w/A1': [line(6)] }, delivered: {} }, 'm0'), 'answered', 'a board with no stamps yet');
  // The orchestrator's command on the card before the handover answers nothing either; the card's close does.
  assert.equal(stateOf({ events: [said(5)], actedOn: { 'w/A1': at(6) }, delivered: stamps({ m5: at(7) }), topic: onA1 }, 'm5'), 'working');
  assert.equal(stateOf({ items: [card({ lane: 'done', closed_at: at(6) })], events: [said(5)] }, 'm5'), 'answered');
});

test("the owner's last word stays owed past a line written before it was handed over, and is picked up at the handover", () => {
  assert.deepEqual(replyWaits({ events: [said(5)], threads: { 'w/A1': [line(6)] }, delivered: stamps({ m5: at(7) }) }), [[at(5), at(7)]]);
  assert.deepEqual(replyWaits({ events: [said(5)], threads: { 'w/A1': [line(6)] } }), [[at(5), null]], 'not handed over: waiting, not picked');
  assert.deepEqual(replyWaits({ events: [said(5)], threads: { 'w/A1': [line(6), line(8)] }, delivered: stamps({ m5: at(7) }) }), []);
  // The ended wait logs the line after the handover, not the earlier one.
  const previous = [{ key: 'w/A1', ref: 'A1', kind: 'reply', since: at(5) }];
  const answered = built({ events: [said(5)], threads: { 'w/A1': [line(6, { text: 'Early' }), line(8, { text: 'Late' })] }, delivered: stamps({ m5: at(7) }) });
  assert.deepEqual(ownerWordEnds(previous, orchestratorWaits(answered), answered, new Date(at(21))).map((e) => [e.endedAt, e.endedBy.text]), [[at(8), 'Late']]);
});

test("a card reads thinking only while it is the orchestrator's topic, whatever was handed over", () => {
  const question = { id: 'q1', topic: 'item:w/A1', question: 'Which?', options: [{ id: 'a', label: 'A' }], asked_at: at(2) };
  const answer = { id: 'e1', ts: at(4), kind: 'owner-answer', data: { id: 'q1', choice: 'a', label: 'A' }, reply: null };
  const owner = { items: [question] };
  // A handover alone, as in a wake's batch, leaves the card waiting.
  assert.equal(cardOf({ events: [answer], owner, delivered: stamps({ e1: at(6) }) }).working, false);
  // Taken, it reads thinking from the take.
  assert.deepEqual(((it) => [it.working, it.workingSince])(cardOf({ events: [answer], owner, delivered: stamps({ e1: at(6) }), topic: onA1 })), [true, at(7)]);
  // Another card's topic leaves it waiting.
  assert.equal(cardOf({ events: [answer], owner, delivered: stamps({ e1: at(6) }), topic: { key: 'w/B2', since: at(7) } }).working, false);
  // A Done card thinks no more.
  assert.equal(cardOf({ items: [card({ lane: 'done', closed_at: at(10) })], events: [answer], owner, topic: onA1 }).working, false);
});

test("an owner message's thread view reads thinking from the topic's take", () => {
  const msgs = threadOf('w/A1', { events: [said(5)], delivered: stamps({ m5: at(7) }), topic: { key: 'w/A1', since: at(8) } });
  assert.deepEqual(msgs.map((m) => [m.state, m.since]), [['working', at(8)]]);
  assert.deepEqual(threadOf('w/A1', { events: [said(5)], delivered: stamps({ m5: at(7) }), topic: null }).map((m) => m.state), ['waiting'], 'not the topic');
});
