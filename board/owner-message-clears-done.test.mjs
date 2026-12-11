// docs/adr/2026-12-10-1737-an-owner-message-clears-every-owner-next.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildBoard, tapPlan } from './domain.mjs';

const at = (minute) => `2026-12-10T10:${String(minute).padStart(2, '0')}:00.000Z`;
const message = (minute) => ({ id: `e${minute}`, ts: at(minute), kind: 'item-message', data: { key: 'w/A1', text: 'one more thing' } });
const answer = (minute) => ({ ts: at(minute), who: 'claude', text: 'Noted.' });
const built = (item, { events = [], thread = [], questions = [] } = {}) => buildBoard({
  now: Date.parse(at(59)), owner: { items: questions }, events, threads: { 'w/A1': thread }, working: {}, prs: {},
  files: [{ slug: 'w', agents: {}, itemFile: { internal: true, items: [{ id: 'A1', title: 'One', created: at(0), ...item }] } }],
}).items.find((i) => i.key === 'w/A1');
const close = (minute, phase, lane) => ({ waits_on_owner: { on: 'close', at: at(minute), phase, lane } });
const owes = (card) => [card.action?.kind ?? null, card.ownerNext ?? null];

test('a message clears the close mark as it clears an Implement mark', () => {
  const card = (ownerWait) => ({ kind: 'work', key: 'w/A1', lane: 'review', storedPhase: 'new', phase: 'new', ownerWait });
  for (const wait of ['close', 'implement']) {
    assert.deepEqual(tapPlan(card(wait), 'item-message', { key: 'w/A1', text: 'a thought' }), [{ do: 'clearOwnerWait' }, { do: 'event' }], wait);
  }
});

test("a Done the card marks waits only until the owner's next message, and comes back with a newer mark", () => {
  const item = { lane: 'review', ...close(2, 'new', 'review') };
  assert.deepEqual(owes(built(item)), ['close', 'Done']);
  // The board server deletes the mark on the message; a mark it missed reads as cleared all the same.
  const said = { events: [message(4)], thread: [answer(5)] };
  assert.deepEqual(owes(built(item, said)), [null, null]);
  assert.deepEqual(owes(built({ ...item, ...close(6, 'new', 'review') }, said)), ['close', 'Done']);
});

test('a research task In Review with nothing to land stops offering Done once the owner writes, until the orchestrator offers it again', () => {
  const item = { lane: 'review', nothing_landed_at: at(2) };
  assert.equal(built(item).action?.kind, 'close');
  const said = { events: [message(4)], thread: [answer(5)] };
  assert.notEqual(built(item, said).action?.kind, 'close');
  assert.notEqual(built(item, said).ownerNext, 'Done');
  assert.equal(built({ ...item, ...close(6, 'new', 'review') }, said).action?.kind, 'close');
});

test("an owner step on a landed card is offered again in its own words after the owner's message", () => {
  const item = { lane: 'done', phase: 'merged', closed_at: at(2), lane_at: at(2), owner_step: 'Restart the hub' };
  assert.deepEqual(owes(built(item)), ['close', 'Restart the hub']);
  const said = { events: [message(4)], thread: [answer(5)] };
  assert.notEqual(built(item, said).action?.kind, 'close');
  const again = built({ ...item, ...close(6, 'merged', 'done') }, said);
  assert.deepEqual([again.action?.kind, again.action?.label], ['close', 'Restart the hub']);
});

test('a question or a script offered after the Done replaces it, so the Done stays gone once they settle', () => {
  const item = { lane: 'review', ...close(2, 'new', 'review') };
  const settled = { id: 'q1', topic: 'item:w/A1', question: 'Which?', options: [{ id: 'A', label: 'One' }], url: null, asked_at: at(3), resolved: 'ANSWERED' };
  assert.deepEqual(owes(built(item, { questions: [settled] })), [null, null]);
  const declined = { ts: at(3), who: 'claude', text: 'Stops it.', script: { id: 's1', body: 'echo hi', sha: 'x', host: 'h', user: 'u' } };
  assert.notEqual(built(item, { thread: [declined] }).action?.kind, 'close');
  // One asked before the mark is the mark's own past: the Done returns once it settles.
  assert.equal(built(item, { questions: [{ ...settled, asked_at: at(1) }] }).action?.kind, 'close');
});
