// docs/adr/2026-12-02-0137-thinking-shows-only-while-the-sessions-turn-holds-the-wait.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildBoard, withHub, turnOf } from './domain.mjs';

const at = (minute) => `2026-12-01T10:${String(minute).padStart(2, '0')}:00.000Z`;
const card = { id: 'A1', title: 'One', created: at(0), phase: 'discussing', lane: 'progress' };
const line = (minute) => ({ ts: at(minute), who: 'claude', text: 'On it.' });
// A build handed back at minute 3 with one judgment call not verified: a calls wait from 3, which no line closes.
const handedBack = { A1: { main: { kind: 'claude', started: at(2), done: at(3), handed_back: at(3), calls: [{ at: at(3), text: 'Kept the name' }], verified: null } } };
// The watcher listening since minute 10, between turns; and the same watcher exited on an event at 12, a turn from 10.
const listening = { pid: 1, since: at(10) };
const woken = { pid: 1, since: at(10), woke_at: at(10), exited_at: at(12) };
const built = ({ watcher, lines = [], events = [], delivered = { since: at(1), events: {} }, agents = handedBack, items = [card] }) =>
  buildBoard({ now: Date.parse(at(59)), owner: {}, events, threads: { 'w/A1': lines }, working: {}, delivered, watcher,
    files: [{ slug: 'w', agents, itemFile: { internal: true, items } }] });
const cardOf = (b) => b.items.find((i) => i.key === 'w/A1');
const callsLine = (b) => b.threadViews['w/A1'].find((m) => m.kind === 'calls');

test('the turn runs from the watcher\'s start while it listens, and from its wake once it has exited', () => {
  assert.equal(turnOf(woken), at(10));
  assert.equal(turnOf({ pid: 1, since: at(10), woke_at: at(20), exited_at: at(21) }), at(20), 'from the wake once it has exited');
  assert.equal(turnOf({ pid: 1, since: at(10), exited_at: at(21) }), at(21), 'an exit no event woke bounds at the exit');
  assert.equal(turnOf(listening), at(10));
  assert.equal(turnOf(null), '', 'a board with no watcher record yet has no bound');
});

test('a wait one write leaves open reads thinking in the turn of the write, and waiting once the watcher listens again', () => {
  // The line at 4 picks the calls wait up in the turn it was written: thinking from then, on the card and its calls line.
  const during = built({ watcher: { pid: 1, since: at(2), exited_at: at(3) }, lines: [line(4)] });
  assert.deepEqual([cardOf(during).working, cardOf(during).workingSince, cardOf(during).waits[0].held], [true, at(4), at(4)]);
  assert.equal(callsLine(during).state, 'working');
  // The watcher listening again ends the turn: the wait still open reads waiting, though it was picked up at 4.
  const after = built({ watcher: listening, lines: [line(4)] });
  assert.deepEqual([cardOf(after).working, cardOf(after).waits[0].held, cardOf(after).waits[0].picked], [false, null, at(4)]);
  assert.equal(callsLine(after).state, 'waiting');
  // The next wake is a new turn: still waiting until the session writes on the card again, then thinking from that write.
  assert.equal(cardOf(built({ watcher: woken, lines: [line(4)] })).working, false);
  const again = built({ watcher: woken, lines: [line(4), line(13)] });
  assert.deepEqual([cardOf(again).working, cardOf(again).workingSince], [true, at(13)]);
});

test("an owner's message handed over in an earlier turn reads waiting, and thinking when handed over in this one", () => {
  const said = { id: 'm5', ts: at(5), kind: 'item-message', data: { key: 'w/A1', text: 'One more thing' }, reply: null };
  const of = (handedAt) => built({ watcher: woken, agents: {}, items: [{ ...card, lane: 'todo' }], events: [said], delivered: { since: at(1), events: { m5: at(handedAt) } } });
  const earlier = of(6);
  assert.deepEqual([cardOf(earlier).working, cardOf(earlier).waits[0].kind, cardOf(earlier).waits[0].held], [false, 'reply', null]);
  assert.equal(earlier.threadViews['w/A1'].find((m) => m.eventId === 'm5').state, 'waiting');
  const now = of(11);
  assert.deepEqual([cardOf(now).working, cardOf(now).workingSince, cardOf(now).waits[0].held], [true, at(11), at(11)]);
  assert.equal(now.threadViews['w/A1'].find((m) => m.eventId === 'm5').state, 'working');
});

test('a card worked while the watcher listens reads thinking on that card alone, until the next watcher starts or the session idles', () => {
  const fresh = { since: at(1), events: {} };
  const other = { id: 'B1', title: 'Two', created: at(0), phase: 'discussing', lane: 'todo' };
  const said = { id: 'm5', ts: at(5), kind: 'item-message', data: { key: 'w/A1', text: 'More' }, reply: null };
  // An inbox read at 11 hands the owner's words over while the watcher listens since 10.
  const read = built({ watcher: listening, agents: {}, items: [{ ...card, lane: 'todo' }, other], events: [said], delivered: { since: at(1), events: { m5: at(11) } } });
  assert.deepEqual([cardOf(read).working, cardOf(read).workingSince], [true, at(11)]);
  assert.equal(read.items.find((i) => i.key === 'w/B1').working, false, 'another card keeps reading waiting');
  // A write on the card while the watcher listens starts it too.
  const wrote = built({ watcher: listening, lines: [line(11)], delivered: fresh });
  assert.deepEqual([cardOf(wrote).working, cardOf(wrote).workingSince], [true, at(11)]);
  // A write before the watcher started listening is an earlier turn.
  assert.equal(cardOf(built({ watcher: listening, lines: [line(9)], delivered: fresh })).working, false);
  // The next watcher's start ends it.
  assert.equal(cardOf(built({ watcher: { pid: 2, since: at(20) }, lines: [line(11)], delivered: fresh })).working, false);
  // So does the session going idle.
  assert.equal(cardOf(withHub(wrote, { listen: 'listening', busy: false })).working, false);
});

test('a card worked mid-watch reads waiting once the watcher wakes for another card, and thinking again on a later write', () => {
  const other = { id: 'B1', title: 'Two', created: at(0), phase: 'discussing', lane: 'todo' };
  const said = { id: 'm5', ts: at(5), kind: 'item-message', data: { key: 'w/B1', text: 'More' }, reply: null };
  const at20 = (lines) => built({ watcher: { pid: 1, since: at(10), woke_at: at(20), exited_at: at(21) }, lines, agents: {}, items: [{ ...card, lane: 'todo' }, other], events: [said], delivered: { since: at(1), events: { m5: at(20) } } });
  const first = at20([line(11)]);
  assert.equal(cardOf(first).working, false, 'worked at 11, before the wake at 20');
  assert.equal(first.items.find((i) => i.key === 'w/B1').working, true, 'the woken card');
  assert.equal(cardOf(at20([line(11), line(22)])).working, true, 'a write after the wake');
});

test("another board's question and a New task's ask read thinking only when picked up in this turn", () => {
  const question = { id: 'q1', ts: at(5), kind: 'board-ask', data: { text: 'Which port?', from: { route: 'orch', title: 'Orch', key: 'o/A1', ref: 'A1' } } };
  const asked = (watcher, markedAt) => buildBoard({ files: [], events: [question], working: { q1: at(markedAt) }, watcher }).boardAsks[0].state;
  assert.equal(asked(woken, 11), 'working');
  assert.equal(asked(woken, 6), 'waiting', 'marked in an earlier turn');
  assert.equal(asked(listening, 6), 'waiting', 'marked before the watcher started');
  const ask = { id: 'a1', ts: at(5), kind: 'ask', data: { text: 'Fix it' }, reply: null };
  const newAsk = (markedAt) => buildBoard({ fromWaves: false, events: [ask], working: { a1: at(markedAt) }, watcher: woken,
    files: [{ slug: 'w', agents: {}, itemFile: { items: [{ id: 'T-1', title: 'Fix it', from_ask: 'a1' }] } }] }).items.find((i) => i.ask)?.ask.state;
  assert.equal(newAsk(11), 'working');
  assert.equal(newAsk(6), 'waiting');
});
