// docs/adr/2026-11-18-0200-the-orchestrators-waits-run-the-owners-words-then-new-todo-in-progress-in-review.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildBoard } from './domain.mjs';
import { orchestratorWaits } from './wait-order.mjs';

const at = (minute) => `2026-12-22T10:${String(minute).padStart(2, '0')}:00.000Z`;
const card = (key, lane, bumpedAt, ...waits) => ({ key, ref: key, title: key, lane, bumpedAt, waits: waits.map(([kind, minute, more = {}]) => ({ kind, since: at(minute), picked: null, next: 'Do', ...more })) });
const order = (items, pastLimit) => orchestratorWaits({ items }, pastLimit).map((w) => [w.key, w.kind]);

test("the owner's words on an unbumped task come before a bumped task's other waits, which come before the lanes'", () => {
  assert.deepEqual(order([
    card('w/T1', 'todo', null, ['staging', 1]),
    card('w/B1', 'progress', at(0), ['calls', 2]),
    card('w/R1', 'review', null, ['reply', 9]),
  ]), [['w/R1', 'reply'], ['w/B1', 'calls'], ['w/T1', 'staging']]);
});

test("the owner's replies, answers and new asks are one group, the bumped tasks' first, the earliest bump first, then the oldest", () => {
  assert.deepEqual(order([
    card('w/R1', 'review', null, ['reply', 5]),
    card('w/N1', 'todo', null, ['intake', 4]),
    card('w/P1', 'progress', null, ['answer', 3]),
    card('w/B2', 'todo', at(2), ['answer', 6]),
    card('w/B1', 'todo', at(1), ['reply', 7], ['calls', 0]),
  ]), [['w/B1', 'reply'], ['w/B2', 'answer'], ['w/P1', 'answer'], ['w/N1', 'intake'], ['w/R1', 'reply'], ['w/B1', 'calls']]);
});

test("a bumped task's other waits keep the order the task lists them in", () => {
  assert.deepEqual(order([card('w/B1', 'progress', at(1), ['ask', 8], ['calls', 2])]), [['w/B1', 'ask'], ['w/B1', 'calls']]);
});

test("a message or ask from someone else waits behind the owner's words and the bumped tasks, ahead of the lanes, and no wait carries the mark", () => {
  const items = [
    card('w/T1', 'todo', null, ['staging', 0]),
    card('w/N1', 'todo', null, ['intake', 1, { notOwner: true }]),
    card('w/S1', 'todo', null, ['slack', 2, { notOwner: true }]),
    card('w/B1', 'progress', at(0), ['calls', 3]),
    card('w/S2', 'todo', null, ['slack', 4]),
  ];
  assert.deepEqual(order(items), [['w/S2', 'slack'], ['w/B1', 'calls'], ['w/S1', 'slack'], ['w/N1', 'intake'], ['w/T1', 'staging']]);
  assert.ok(orchestratorWaits({ items }).every((w) => !('notOwner' in w) && !('lane' in w)));
});

test("a test run past its limit waits behind the owner's words and ahead of everything else", () => {
  const past = { key: 'w/P1', ref: 'P1', title: 'One', kind: 'tests', since: at(0), picked: null, next: 'Answer', bumpedAt: null };
  assert.deepEqual(order([card('w/B1', 'progress', at(0), ['calls', 1]), card('w/T1', 'todo', null, ['reply', 2])], [past]),
    [['w/T1', 'reply'], ['w/P1', 'tests'], ['w/B1', 'calls']]);
});

test("a built board marks who wrote each ask and Slack message: the owner's come first, a teammate's, a session's and an agent's after a bumped task's", () => {
  const ask = (id, minute, data = {}) => ({ id, ts: at(minute), kind: 'ask', data: { text: `Task ${id}`, ...data }, reply: null });
  const slack = (by) => ({ routed: { via: 'slack', at: at(1), link: 'https://acme.slack.com/a', slack: { channel: 'D1', ts: '1.1' }, ...(by ? { by } : {}) } });
  const copied = (id, minute, by) => ({ id, ts: at(minute), kind: 'item-message', data: { key: 'w/M1', text: 'thanks', sendId: `slack:D1:${minute}`, slack: { link: 'https://acme.slack.com/b', thread: { channel: 'D1', thread_ts: '1.1' }, ...(by ? { by } : {}) } }, reply: null });
  const asks = { mate: slack('Sam'), builder: { asked: { by: 'builder', ref: 'B1', key: 'w/B1' } }, session: { routed: { via: 'handoff', at: at(1) } }, typed: {}, mine: slack() };
  const items = [
    { id: 'B1', title: 'Bumped', lane: 'todo', phase: 'staging', staged_at: at(0) },
    { id: 'M1', title: 'Talk', lane: 'todo', phase: 'discussing', sorted_at: at(0) },
    ...Object.keys(asks).map((id) => ({ id, title: id, lane: 'todo', from_ask: id })),
  ];
  const events = [
    { id: 'bump', ts: at(0), kind: 'card-bump', data: { key: 'w/B1' }, reply: null },
    ...Object.entries(asks).map(([id, data], i) => ask(id, i + 1, data)),
    copied('theirs', 8, 'Sam'), copied('own', 9),
  ];
  const waits = orchestratorWaits(buildBoard({ now: Date.parse(at(59)), owner: {}, events, threads: {}, working: {}, files: [{ slug: 'w', agents: {}, itemFile: { internal: true, items } }] }));
  const place = (key, kind, minute) => waits.findIndex((w) => w.key === key && w.kind === kind && w.since === at(minute));
  const bumped = waits.findIndex((w) => w.key === 'w/B1');
  const before = [place('w/typed', 'intake', 4), place('w/mine', 'intake', 5), place('w/M1', 'slack', 9)];
  const after = [place('w/mate', 'intake', 1), place('w/builder', 'intake', 2), place('w/session', 'intake', 3), place('w/M1', 'slack', 8)];
  assert.ok([bumped, ...before, ...after].every((i) => i >= 0), JSON.stringify(waits.map((w) => [w.key, w.kind, w.since])));
  assert.ok(before.every((i) => i < bumped), "the owner's words, typed or from Slack");
  assert.ok(after.every((i) => i > bumped), "everyone else's");
});
