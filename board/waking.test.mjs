import test from 'node:test';
import assert from 'node:assert/strict';
import { buildBoard, withHub } from './domain.mjs';

// docs/adr/2026-12-21-2231-a-task-reads-waking-up-while-its-orchestrator-starts.md
const ts = '2026-10-23T08:00:00Z';
const events = [
  { id: 'a1', ts, kind: 'ask', data: { text: 'Hi' }, reply: null },
  { id: 'm1', ts, kind: 'item-message', data: { key: 'w/T-1', text: 'And this' }, reply: null },
  { id: 'q1', ts, kind: 'board-ask', data: { text: 'Why?', from: { route: '/other', title: 'Other' } } },
];
const files = [{ slug: 'w', itemFile: { items: [{ id: 'T-1', title: 'Hi', from_ask: 'a1' }] } }];
const built = buildBoard({ fromWaves: false, files, events });
// The four places a task waits on the orchestrator: its New entry, a thread message's footer, a board's question and
// its card's line.
const places = (b) => {
  const card = b.items.find((i) => i.key === 'w/T-1');
  return [card.ask.state, b.threadViews['w/T-1'].find((m) => m.eventId === 'm1').state, b.boardAsks[0].state, card.waking ?? false];
};

test('every place a task waits on the orchestrator reads starting while it boots, and waiting otherwise', () => {
  assert.deepEqual(places(withHub(built, { listen: 'starting' })), ['starting', 'starting', 'starting', true]);
  for (const listen of ['listening', 'asleep', 'deaf']) {
    assert.deepEqual(places(withHub(built, { listen })), ['waiting', 'waiting', 'waiting', false], listen);
  }
  assert.deepEqual(places(built), ['waiting', 'waiting', 'waiting', false], 'the shared build is not changed');
});

test('a message thought about before the orchestrator went down reads starting while it boots again', () => {
  const working = { m1: '2026-10-23T08:01:00Z' };
  const picked = buildBoard({ fromWaves: false, files, events, working, topic: { key: 'w/T-1', since: '2026-10-23T08:02:00Z' } });
  const m1 = (b) => b.threadViews['w/T-1'].find((m) => m.eventId === 'm1');
  assert.equal(m1(picked).state, 'working');
  assert.deepEqual([m1(withHub(picked, { listen: 'starting' })).state, m1(withHub(picked, { listen: 'starting' })).since], ['starting', undefined]);
});
