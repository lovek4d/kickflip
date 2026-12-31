// docs/adr/2026-11-18-0200-the-orchestrators-waits-run-the-owners-words-then-new-todo-in-progress-in-review.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildBoard, eventWaits } from './domain.mjs';
import { orchestratorWaits } from './wait-order.mjs';

const at = (minute) => `2026-12-22T10:${String(minute).padStart(2, '0')}:00.000Z`;
const board = { from: 'board' };
const outside = { from: 'outside' };
const agent = { from: 'agent' };
const card = (key, lane, bumpedAt, ...waits) => ({ key, ref: key, title: key, lane, bumpedAt, waits: waits.map(([kind, minute, more = {}]) => ({ kind, since: at(minute), picked: null, next: 'Do', ...more })) });
const order = (items, more) => orchestratorWaits({ items }, more).map((w) => [w.key, w.kind]);

test("the owner's words on an unbumped task come before a bumped task's other waits, which come before the lanes'", () => {
  assert.deepEqual(order([
    card('w/T1', 'todo', null, ['staging', 1]),
    card('w/B1', 'progress', at(0), ['calls', 2]),
    card('w/R1', 'review', null, ['reply', 9, board]),
  ]), [['w/R1', 'reply'], ['w/B1', 'calls'], ['w/T1', 'staging']]);
});

test("the owner's replies, answers and new asks are one group, the bumped tasks' first, each oldest first whenever bumped", () => {
  assert.deepEqual(order([
    card('w/R1', 'review', null, ['reply', 5, board]),
    card('w/N1', 'todo', null, ['intake', 4, board]),
    card('w/P1', 'progress', null, ['answer', 3, board]),
    card('w/B2', 'todo', at(2), ['answer', 6, board]),
    card('w/B1', 'todo', at(1), ['reply', 7, board], ['calls', 0]),
  ]), [['w/B2', 'answer'], ['w/B1', 'reply'], ['w/P1', 'answer'], ['w/N1', 'intake'], ['w/R1', 'reply'], ['w/B1', 'calls']]);
});

test("bumped tasks' other waits run in the order unbumped ones do: down the lanes, the oldest first", () => {
  assert.deepEqual(order([
    card('w/R1', 'review', at(1), ['stale', 1]),
    card('w/B1', 'progress', at(2), ['ask', 8], ['calls', 2]),
    card('w/T1', 'todo', at(3), ['staging', 9]),
  ]), [['w/T1', 'staging'], ['w/B1', 'calls'], ['w/B1', 'ask'], ['w/R1', 'stale']]);
});

// [Force run is a group of its own, one step above a bump](../docs/adr/2026-12-30-2110-force-run-is-a-group-of-its-own-one-step-above-a-bump.md)
test("a forced task's waits come ahead of the bumped ones' in each group, and its other waits still after the owner's words", () => {
  const forced = { forcedAt: at(9) };
  assert.deepEqual(order([
    card('w/B1', 'todo', at(0), ['answer', 2, board], ['calls', 1]),
    { ...card('w/F1', 'review', null, ['stale', 8]), ...forced },
    { ...card('w/F2', 'progress', at(0), ['reply', 7, board]), ...forced },
    card('w/T1', 'todo', null, ['reply', 1, board], ['staging', 1]),
  ]), [['w/F2', 'reply'], ['w/B1', 'answer'], ['w/T1', 'reply'], ['w/F1', 'stale'], ['w/B1', 'calls'], ['w/T1', 'staging']]);
});

test("messages from outside the board are one group right behind the owner's words on it, the bumped tasks' first, then the oldest", () => {
  const day = { key: 'e1', ref: 'Slack · Ann', title: 'Ann wrote', kind: 'slack-question', since: at(3), picked: null, next: 'Read', link: '', from: 'outside' };
  const past = { key: 'w/P1', ref: 'P1', title: 'One', kind: 'tests', since: at(0), picked: null, next: 'Answer', bumpedAt: null };
  const items = [
    card('w/T1', 'todo', null, ['staging', 0]),
    card('w/N1', 'todo', null, ['intake', 1, agent]),
    card('w/N2', 'todo', null, ['intake', 4, outside]),
    card('w/S1', 'todo', null, ['slack', 2, outside]),
    card('w/V1', 'review', null, ['pr-comment', 5, outside], ['pr-comment', 1]),
    card('w/B1', 'progress', at(0), ['calls', 3], ['slack', 8, outside]),
    card('w/R1', 'review', null, ['reply', 9, board]),
  ];
  const waits = orchestratorWaits({ items }, { pastLimit: [past], outside: [day] });
  assert.deepEqual(waits.map((w) => [w.key, w.kind]), [
    ['w/R1', 'reply'],
    ['w/B1', 'slack'], ['w/S1', 'slack'], ['e1', 'slack-question'], ['w/N2', 'intake'], ['w/V1', 'pr-comment'],
    ['w/P1', 'tests'],
    ['w/B1', 'calls'],
    ['w/N1', 'intake'], ['w/T1', 'staging'], ['w/V1', 'pr-comment'],
  ]);
  assert.ok(waits.every((w) => !('from' in w) && !('lane' in w)), 'no wait carries the marks');
});

test("a message in a reviewer's day thread is from outside, whoever wrote it, unless it expects no answer", () => {
  const said = (id, from, answer) => ({ id, ts: at(1), kind: 'slack-question', data: { reviewer: 'Ann', from, answer } });
  assert.deepEqual(eventWaits([said('ann', 'reviewer', true), said('own', 'owner', true), said('thanks', 'owner', false)]).map((w) => [w.key, w.from]),
    [['ann', 'outside'], ['own', 'outside'], ['thanks', undefined]]);
});

const built = (items, events, agents = {}, threads = {}) => orchestratorWaits(buildBoard({ now: Date.parse(at(59)), owner: {}, events, threads, working: {}, files: [{ slug: 'w', agents, itemFile: { internal: true, repo: 'o/r', items } }] }));
const copied = (id, minute, source, by) => ({ id, ts: at(minute), kind: 'item-message', data: { key: 'w/M1', text: 'thanks', sendId: `${source}:${minute}`, [source]: { link: 'https://example.com/b', ...(source === 'slack' ? { thread: { channel: 'D1', thread_ts: '1.1' } } : { issue: 'ENG-1' }), ...(by ? { by } : {}) } }, reply: null });
const talk = { id: 'M1', title: 'Talk', lane: 'todo', phase: 'discussing', sorted_at: at(0) };
const bumpedCard = { id: 'B1', title: 'Bumped', lane: 'todo', phase: 'staging', staged_at: at(0) };
const bump = { id: 'bump', ts: at(0), kind: 'card-bump', data: { key: 'w/B1' }, reply: null };

test('a built board runs what the owner typed on it, then every Slack ask and message, a bumped task, then what agents and sessions ask', () => {
  const ask = (id, minute, data = {}) => ({ id, ts: at(minute), kind: 'ask', data: { text: `Task ${id}`, ...data }, reply: null });
  const slack = (by) => ({ routed: { via: 'slack', at: at(1), link: 'https://acme.slack.com/a', slack: { channel: 'D1', ts: '1.1' }, ...(by ? { by } : {}) } });
  const asks = { mate: slack('Sam'), builder: { asked: { by: 'builder', ref: 'B1', key: 'w/B1' } }, session: { routed: { via: 'handoff', at: at(1) } }, typed: {}, mine: slack() };
  const waits = built(
    [bumpedCard, talk, ...Object.keys(asks).map((id) => ({ id, title: id, lane: 'todo', from_ask: id }))],
    [bump, ...Object.entries(asks).map(([id, data], i) => ask(id, i + 1, data)), copied('theirs', 8, 'slack', 'Sam'), copied('own', 9, 'slack')],
  );
  assert.deepEqual(waits.map((w) => [w.key, w.kind, w.since]), [
    ['w/typed', 'intake', at(4)],
    ['w/mate', 'intake', at(1)], ['w/mate', 'slack', at(1)], ['w/mine', 'intake', at(5)], ['w/mine', 'slack', at(5)], ['w/M1', 'slack', at(8)], ['w/M1', 'reply', at(9)], ['w/M1', 'slack', at(9)],
    ['w/B1', 'staging', at(0)],
    ['w/builder', 'intake', at(2)], ['w/session', 'intake', at(3)],
  ]);
});

test("a reply wait on a Linear or GitHub comment alone is from outside; one that holds the owner's own board message is theirs", () => {
  const typed = { id: 'typed', ts: at(5), kind: 'item-message', data: { key: 'w/M1', text: 'Hold off' }, reply: null };
  const other = { id: 'M2', title: 'Other', lane: 'todo', phase: 'discussing', sorted_at: at(0) };
  const later = { id: 'later', ts: at(7), kind: 'item-message', data: { key: 'w/M2', text: 'And this' }, reply: null };
  const keys = (events) => built([bumpedCard, talk, other], [bump, later, ...events]).map((w) => w.key);
  for (const source of ['linear', 'github']) {
    assert.deepEqual(keys([copied('c', 2, source, 'Ann')]), ['w/M2', 'w/M1', 'w/B1'], source);
    assert.deepEqual(keys([copied('c', 2, source, 'Ann'), typed]), ['w/M1', 'w/M2', 'w/B1'], `${source}, with the owner's words`);
  }
});

test("a person's PR comment is from outside; a bot's, and one its builder answers, stay with their lane", () => {
  const comment = (id, more = {}) => ({ id, kind: 'issue_comment', repo: 'o/r', pr: 5, at: at(id), who: 'Ann', words: 'Why?', url: `https://github.com/o/r/pull/5#issuecomment-${id}`, ...more });
  const reviewed = { id: 'V1', title: 'Reviewed', lane: 'review', phase: 'ready', prs: [{ number: 5 }], pr_comments: [comment(2, { bot: true }), comment(3)] };
  const ids = (waits) => waits.filter((w) => ['pr-comment', 'staging'].includes(w.kind)).map((w) => w.id ?? w.key);
  assert.deepEqual(ids(built([bumpedCard, reviewed], [bump])), [3, 'w/B1', 2]);
  const told = { ts: at(9), who: 'claude', kind: 'hub', line: 'builder-told', text: 'Passed to the builder: answer after your push' };
  const building = { ...reviewed, lane: 'progress', pr_comments: [comment(3), comment(10)] };
  assert.deepEqual(ids(built([bumpedCard, building], [bump], { V1: { main: { started: at(1), kind: 'claude' } } }, { 'w/V1': [told] })), [10, 'w/B1', 3]);
});
