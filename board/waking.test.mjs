import test from 'node:test';
import assert from 'node:assert/strict';
import { buildBoard, withHub } from './domain.mjs';
import { needsAnswer } from './needs.mjs';
import { boardStatus, readNeeds } from '../hub/home.mjs';

// docs/adr/2026-12-22-1617-waking-up-is-only-an-orchestrator-that-isnt-running.md
const at = (minute) => `2026-10-23T08:${String(minute).padStart(2, '0')}:00Z`;
const says = (id, card, minute) => ({ id, ts: at(minute), kind: 'item-message', data: { key: `w/${card}`, text: id }, reply: null });
const asksUs = (id, minute) => ({ id, ts: at(minute), kind: 'board-ask', data: { text: 'Why?', from: { route: '/other', title: 'Other' } } });
const board = (events, more = {}) => buildBoard({ fromWaves: false, files: [{ slug: 'w', itemFile: { items: [{ id: 'T-1', title: 'One' }, { id: 'T-2', title: 'Two' }] } }], events, ...more });
const footer = (b, id) => b.items.flatMap((i) => b.threadViews[i.key]).find((m) => m.eventId === id).state;
const row = (b) => boardStatus(readNeeds(needsAnswer(b)));
const waking = (since, count = 1) => ({ shape: 'pulse', colour: 'grey', word: 'waking up', since, count, of: 'task' });
const waiting = (since, count = 1) => ({ shape: 'pulse', colour: 'grey', word: 'waiting', since, count, of: 'task' });
const AWAKENING = [{ listen: 'asleep' }, { listen: 'starting' }];
const LISTENING = [{ listen: 'listening', busy: true }, { listen: 'listening', busy: false }];

test('one message to a board whose orchestrator is not running reads waking up until it reads thinking, never waiting, and the row says the same', () => {
  const events = [says('m1', 'T-1', 0)];
  for (const hub of AWAKENING) {
    const b = withHub(board(events), hub);
    assert.equal(footer(b, 'm1'), 'starting', JSON.stringify(hub));
    assert.equal(b.items.find((i) => i.key === 'w/T-1').waking, true);
    assert.deepEqual(row(b), waking(at(0)), JSON.stringify(hub));
  }
  const taken = withHub(board(events, { delivered: { events: { m1: at(1) } }, topic: { key: 'w/T-1', since: at(1) } }), { listen: 'listening', busy: true });
  assert.equal(footer(taken, 'm1'), 'working');
  assert.equal(row(taken).word, 'thinking');
});

test('one message a running orchestrator has not taken up reads waiting, on its card and in the row too, never idle', () => {
  for (const hub of LISTENING) {
    const b = withHub(board([says('m1', 'T-1', 0)]), hub);
    assert.equal(footer(b, 'm1'), 'waiting', JSON.stringify(hub));
    assert.equal(b.items.some((i) => i.waking), false);
    assert.deepEqual(row(b), waiting(at(0)), JSON.stringify(hub));
  }
});

test('of two messages to an asleep board the first wakes it and the second waits behind it, and no line goes back to waiting', () => {
  const events = [says('m1', 'T-1', 0), says('m2', 'T-2', 1)];
  const both = (b) => [footer(b, 'm1'), footer(b, 'm2')];
  for (const hub of AWAKENING) {
    const b = withHub(board(events), hub);
    assert.deepEqual(both(b), ['starting', 'waiting'], JSON.stringify(hub));
    assert.deepEqual(b.items.filter((i) => i.waking).map((i) => i.key), ['w/T-1']);
    assert.deepEqual(row(b), waking(at(0), 2), 'the row counts the one behind it too');
  }
  assert.deepEqual(row(withHub(board([...events, asksUs('q1', 2)]), { listen: 'listening', busy: false })), waiting(at(0), 3), "another board's question counts");
  const awake = { listen: 'listening', busy: true };
  const first = withHub(board(events, { delivered: { events: { m1: at(2) } }, topic: { key: 'w/T-1', since: at(2) } }), awake);
  assert.deepEqual([both(first), row(first).word], [['working', 'waiting'], 'thinking']);
});

test('two messages on one task read waking up and waiting', () => {
  const b = withHub(board([says('m1', 'T-1', 0), says('m2', 'T-1', 1)]), { listen: 'asleep' });
  assert.deepEqual([footer(b, 'm1'), footer(b, 'm2')], ['starting', 'waiting']);
});

test("the owner's message wakes the board ahead of an older question of another board's, which wakes it when alone", () => {
  const ask = asksUs('q1', 0);
  const b = withHub(board([ask, says('m1', 'T-1', 5)]), { listen: 'asleep' });
  assert.deepEqual([b.boardAsks[0].state, footer(b, 'm1')], ['waiting', 'starting']);
  const alone = withHub(board([ask]), { listen: 'asleep' });
  assert.equal(alone.boardAsks[0].state, 'starting');
  assert.deepEqual(row(alone), waking(at(0)));
  const running = withHub(board([ask]), { listen: 'listening', busy: false });
  assert.equal(running.boardAsks[0].state, 'waiting');
  assert.deepEqual(row(running), waiting(at(0)));
});

test("a New task's ask reads waking up in the New strip and in its thread, and waiting while the orchestrator runs", () => {
  const ask = { id: 'a1', ts: at(0), kind: 'ask', data: { text: 'Hi' }, reply: null };
  const built = buildBoard({ fromWaves: false, files: [{ slug: 'w', itemFile: { items: [{ id: 'T-1', title: 'Hi', from_ask: 'a1' }] } }], events: [ask] });
  const b = withHub(built, { listen: 'asleep' });
  assert.deepEqual([b.items[0].ask.state, footer(b, 'a1')], ['starting', 'starting']);
  assert.equal(built.items[0].ask.state, 'waiting', 'the shared build is not changed');
  const running = withHub(built, { listen: 'listening', busy: false });
  assert.deepEqual([running.items[0].ask.state, footer(running, 'a1')], ['waiting', 'waiting']);
});

test('nothing reads waking up or waiting while the start is held, Claude is logged out or the board stopped listening, and the row is idle, asleep with its session stopped, or not listening', () => {
  for (const hub of [{ listen: 'asleep', held: true }, { listen: 'starting', held: true }, { listen: 'listening', held: true }, { listen: 'deaf' }]) {
    const b = withHub(board([says('m1', 'T-1', 0)]), hub);
    assert.equal(footer(b, 'm1'), 'waiting', JSON.stringify(hub));
    assert.equal(b.items.some((i) => i.waking), false);
    assert.equal(row(b).word, { asleep: 'asleep', deaf: 'not listening' }[hub.listen] ?? 'idle');
  }
});

test('a board nothing waits on reads idle, or asleep with its session stopped, a ready task a pause holds and the backlog included', () => {
  const files = [{ slug: 'w', itemFile: { items: [{ id: 'T-1', title: 'One', phase: 'ready' }] } }];
  assert.equal(row(withHub(buildBoard({ fromWaves: false, files, events: [] }), { listen: 'asleep', held: true })).word, 'asleep');
  for (const [listen, word] of [['asleep', 'asleep'], ['listening', 'idle']]) assert.equal(row(withHub(board([]), { listen })).word, word, listen);
});

test('a message thought about before the orchestrator went down reads waking up while it boots again', () => {
  const picked = board([says('m1', 'T-1', 0)], { delivered: { events: { m1: at(1) } }, topic: { key: 'w/T-1', since: at(2) } });
  assert.equal(footer(picked, 'm1'), 'working');
  assert.equal(footer(withHub(picked, { listen: 'starting' }), 'm1'), 'starting');
});
