// docs/adr/2026-11-16-1900-every-pending-thread-message-reads-its-state-from-one-seam.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildBoard, pendingState, RESOLVED_AS } from './domain.mjs';

const at = (minute) => `2026-11-16T10:${String(minute).padStart(2, '0')}:00.000Z`;
const card = { id: 'A1', title: 'One', created: at(0), phase: 'discussing', lane: 'todo' };
// Two questions on the card; Send resolved both, as sent, a moment after the owner's submit at minute 5
// (store.mjs resolveSentAnswers).
const sent = { resolved: 'Answered', resolved_as: RESOLVED_AS.sent,resolved_at: '2026-11-16T10:05:00.300Z' };
const owner = (resolution = sent) => ({ items: ['q1', 'q2'].map((id) => ({ id, topic: 'item:w/A1', question: `${id}?`, ...resolution })) });
const answer = (id) => ({ id: `a-${id}`, ts: at(5), kind: 'owner-answer', data: { id, choice: 'A', label: 'A. Yes', note: '', sendId: 's1' }, reply: null });
const reply = { id: 'm5', ts: at(5), kind: 'item-message', data: { key: 'w/A1', text: 'One more thing' }, reply: null };
const request = { id: 'p5', ts: at(5), kind: 'prototype-request', data: { key: 'w/A1' }, reply: null };
const line = (minute) => ({ ts: at(minute), who: 'claude', text: 'On it.' });
const stamps = (ids, minute) => ({ since: at(1), events: Object.fromEntries(ids.map((id) => [id, at(minute)])) });
// The card is the orchestrator's topic from minute 6 (topic.test.mjs reads a card that isn't).
const topic = { key: 'w/A1', since: at(6) };
const thread = ({ events, delivered = { since: at(1), events: {} }, threads = [], resolution }) =>
  buildBoard({ now: Date.parse(at(59)), owner: owner(resolution), events, threads: { 'w/A1': threads }, working: {}, delivered, topic,
    files: [{ slug: 'w', agents: {}, itemFile: { internal: true, items: [card] } }] }).threadViews['w/A1'];
// Each message of the owner's on the card: [kind, state], a folded submit once.
const states = (snapshot) => thread(snapshot).filter((m) => m.eventId).map((m) => [m.kind, m.state]);

test("a submitted set of answers Send resolved reads waiting, then thinking once handed over, then clears at the orchestrator's next line", () => {
  const events = [answer('q1'), answer('q2')];
  const ids = events.map((e) => e.id);
  assert.deepEqual(states({ events }), [['owner-answer', 'waiting']], 'one message for the set, waiting');
  assert.deepEqual(states({ events, delivered: stamps(ids, 6) }), [['owner-answer', 'working']], 'thinking once handed over');
  assert.equal(thread({ events, delivered: stamps(ids, 6) })[0].since, at(6), 'thinking since the handover');
  assert.deepEqual(states({ events, delivered: stamps(ids, 6), threads: [line(7)] }), [['owner-answer', 'answered']], 'cleared by the line after it');
});

test("an answer the orchestrator resolved itself is acted on, while Send's Answered resolution leaves it pending", () => {
  const events = [answer('q1')];
  assert.deepEqual(states({ events, resolution: { resolved: 'Going with A', resolved_at: at(6) } }), [['owner-answer', 'answered']]);
  assert.deepEqual(states({ events, resolution: { resolved: 'Answered', resolved_at: at(6) } }), [['owner-answer', 'answered']], 'its own words, whatever they are');
  assert.deepEqual(states({ events, resolution: sent }), [['owner-answer', 'waiting']]);
});

test('a reply and a request line read the same as a submit: waiting, thinking, then cleared', () => {
  for (const e of [reply, request]) {
    assert.deepEqual(states({ events: [e] }), [[e.kind, 'waiting']], e.kind);
    assert.deepEqual(states({ events: [e], delivered: stamps([e.id], 6) }), [[e.kind, 'working']], e.kind);
    assert.deepEqual(states({ events: [e], delivered: stamps([e.id], 6), threads: [line(7)] }), [[e.kind, 'answered']], e.kind);
  }
});

test('the seam decides every pending state from the same inputs', () => {
  assert.deepEqual(pendingState({}), { state: 'waiting' });
  assert.deepEqual(pendingState({ picked: at(6) }), { state: 'working', since: at(6) }, 'no topic named: picked up and not answered');
  assert.deepEqual(pendingState({ picked: at(6), topic: null }), { state: 'waiting' }, 'the card is not the topic');
  assert.deepEqual(pendingState({ picked: at(6), topic: { since: at(8), background: false } }), { state: 'working', since: at(8) }, 'on the topic, from when it was taken');
  assert.deepEqual(pendingState({ picked: at(6), topic: { since: at(8), background: true } }), { state: 'working', since: at(8), background: true });
  assert.deepEqual(pendingState({ topic: { since: at(8), background: false } }), { state: 'waiting' }, 'not handed over yet');
  assert.deepEqual(pendingState({ picked: at(6), handed: at(6), answeredAt: at(7) }), { state: 'answered' });
  assert.deepEqual(pendingState({ picked: at(6), handed: at(6), answeredAt: at(5) }), { state: 'working', since: at(6) }, 'a line before the handover answers nothing');
  assert.deepEqual(pendingState({ picked: at(6), cleared: true }), { state: 'answered' });
  assert.deepEqual(pendingState({ replied: true, cleared: true }), { state: 'replied' });
});

test("a builder's unverified judgment calls read the calls wait: waiting, then thinking while the card is the topic, and no state once verified", () => {
  const build = (verified = null) => ({ A1: { main: { kind: 'claude', started: at(2), done: at(3), handed_back: at(3), calls: [{ at: at(3), text: 'Kept the name' }], verified } } });
  const calls = (agents, held = null) => buildBoard({ now: Date.parse(at(59)), owner: owner(), events: [], threads: { 'w/A1': [] }, working: {}, delivered: { since: at(1), events: {} }, topic: held,
    files: [{ slug: 'w', agents, itemFile: { internal: true, items: [{ ...card, lane: 'progress' }] } }] }).threadViews['w/A1'].find((m) => m.kind === 'calls');
  assert.equal(calls(build()).state, 'waiting');
  assert.deepEqual([calls(build(), { key: 'w/A1', since: at(4) }).state, calls(build(), { key: 'w/A1', since: at(4) }).since], ['working', at(4)], 'thinking from when the orchestrator took the card');
  assert.equal(calls(build({ at: at(10), note: '' })).state, undefined, 'verified: no wait, no state');
});

// docs/adr/2026-12-05-0220-a-waiting-message-draws-last-and-an-answered-one-above-its-answer.md
test("an answered message names the first orchestrator line after it was handed over, which it draws above; one cleared without a line names none", () => {
  const answeredBy = (snapshot) => thread(snapshot).filter((m) => m.eventId).map((m) => [m.state, m.answeredBy]);
  const delivered = stamps([reply.id], 8);
  const lines = [line(7), { ...line(9), kind: 'status' }, line(10), line(12)];
  assert.deepEqual(answeredBy({ events: [reply], delivered, threads: lines }), [['answered', at(10)]], 'a line before the handover and a status line answer nothing');
  assert.deepEqual(answeredBy({ events: [reply], delivered, threads: [line(7)] }), [['working', undefined]]);
  const cleared = buildBoard({ now: Date.parse(at(59)), owner: owner(), events: [reply], threads: {}, working: {}, delivered, actedOn: { 'w/A1': at(11) },
    files: [{ slug: 'w', agents: {}, itemFile: { internal: true, items: [card] } }] }).threadViews['w/A1'];
  assert.deepEqual(cleared.filter((m) => m.eventId).map((m) => [m.state, m.answeredBy]), [['answered', undefined]], 'acted on with no line');
  const submit = [answer('q1'), answer('q2')];
  assert.deepEqual(answeredBy({ events: submit, delivered: stamps(submit.map((e) => e.id), 6), threads: [line(7)] }), [['answered', at(7)]], 'a folded submit');
  const slack = { ...reply, data: { ...reply.data, via: 'slack', slack: { channel: 'C1', ts: '1.1' } } };
  assert.deepEqual(thread({ events: [slack], delivered, threads: [line(10)] }).filter((m) => m.eventId).map((m) => m.answeredBy), [undefined], 'a line answers no Slack message');
});
