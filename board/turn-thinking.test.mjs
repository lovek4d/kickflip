// docs/adr/2026-12-02-0137-thinking-shows-only-while-the-sessions-turn-holds-the-wait.md
// A card's thinking reads the orchestrator's topic (topic.test.mjs), its New strip ask's too; the turn bounds another
// board's questions. Both are read here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildBoard, turnOf } from './domain.mjs';

const at = (minute) => `2026-12-01T10:${String(minute).padStart(2, '0')}:00.000Z`;
// The watcher listening since minute 10, between turns; and the same watcher exited on an event at 12, a turn from 10.
const listening = { pid: 1, since: at(10) };
const woken = { pid: 1, since: at(10), woke_at: at(10), exited_at: at(12) };

test('the turn runs from the watcher\'s start while it listens, and from its wake once it has exited', () => {
  assert.equal(turnOf(woken), at(10));
  assert.equal(turnOf({ pid: 1, since: at(10), woke_at: at(20), exited_at: at(21) }), at(20), 'from the wake once it has exited');
  assert.equal(turnOf({ pid: 1, since: at(10), exited_at: at(21) }), at(21), 'an exit no event woke bounds at the exit');
  assert.equal(turnOf(listening), at(10));
  assert.equal(turnOf(null), '', 'a board with no watcher record yet has no bound');
});

test("another board's question reads thinking only when picked up in this turn, and a New task's ask only while its card is the topic", () => {
  const question = { id: 'q1', ts: at(5), kind: 'board-ask', data: { text: 'Which port?', from: { route: 'orch', title: 'Orch', key: 'o/A1', ref: 'A1' } } };
  const asked = (watcher, markedAt) => buildBoard({ files: [], events: [question], delivered: { events: { q1: at(markedAt) } }, watcher }).boardAsks[0].state;
  assert.equal(asked(woken, 11), 'working');
  assert.equal(asked(woken, 6), 'waiting', 'marked in an earlier turn');
  assert.equal(asked(listening, 6), 'waiting', 'marked before the watcher started');
  const ask = { id: 'a1', ts: at(5), kind: 'ask', data: { text: 'Fix it' }, reply: null };
  const newAsk = (topic) => buildBoard({ fromWaves: false, events: [ask], delivered: { events: { a1: at(11) } }, watcher: woken, topic,
    files: [{ slug: 'w', agents: {}, itemFile: { items: [{ id: 'T-1', title: 'Fix it', from_ask: 'a1' }] } }] }).items.find((i) => i.ask);
  assert.deepEqual([newAsk({ key: 'w/T-1', since: at(11) }).ask.state, newAsk({ key: 'w/T-1', since: at(11) }).working], ['working', true]);
  assert.deepEqual([newAsk(null).ask.state, newAsk(null).working], ['waiting', false], 'picked up, but not the topic');
  assert.equal(newAsk({ key: 'w/A9', since: at(11) }).ask.state, 'waiting', 'another card is the topic');
});
