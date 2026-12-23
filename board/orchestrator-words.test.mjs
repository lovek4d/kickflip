// [Only the orchestrator's own words pick a wait up](../docs/adr/2026-12-23-2100-only-the-orchestrators-own-words-pick-a-wait-up.md)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildBoard, orchestratorWaits, waitsStep } from './domain.mjs';

const at = (minute) => `2026-12-23T18:${String(minute).padStart(2, '0')}:00.000Z`;
const ORCHESTRATOR = { role: 'orchestrator' };
const BUILDER = { role: 'builder', run: { key: 'w/A1', agent: 'main', label: 'Builder' } };
const BOARD = { role: 'board' };
const line = (minute, actor, rest = {}) => ({ ts: at(minute), who: 'claude', text: 'On it.', ...(actor && { actor }), ...rest });
const cancelled = (minute) => line(minute, BUILDER, { kind: 'hub', line: 'land-cancelled' });

// A card In Progress whose builder started at 10 and said nothing since, read at 40.
const built = ({ lines = [], events = [], delivered = { since: at(0), events: {} }, agents = { A1: { main: { kind: 'claude', started: at(10) } } } } = {}) => buildBoard({
  now: Date.parse(at(40)), owner: {}, events, threads: { 'w/A1': lines }, working: {}, delivered, actedOn: {},
  files: [{ slug: 'w', agents, itemFile: { internal: true, items: [{ id: 'A1', title: 'One', created: at(0), phase: 'ready', lane: 'progress' }] } }],
});
const staleOf = (lines) => orchestratorWaits(built({ lines })).find((w) => w.kind === 'stale');

test("a stale build the board's and the builder's lines followed wakes the orchestrator as its wait opens", () => {
  const wait = staleOf([cancelled(20), line(21, BOARD), line(22, BUILDER)]);
  assert.equal(wait.picked, null);
  assert.deepEqual(waitsStep([], [wait], new Date(at(40))).waking.map((w) => w.kind), ['stale']);
});

test("only the orchestrator's own line picks a wait up, or one older than the actor field", () => {
  assert.equal(staleOf([line(20, ORCHESTRATOR)]).picked, at(20));
  assert.equal(staleOf([line(20, null)]).picked, at(20), 'an old line reads as before');
  assert.equal(staleOf([line(20, ORCHESTRATOR, { kind: 'hub', line: 'pushed' })]).picked, null, 'a status line a command wrote');
  assert.equal(staleOf([line(20, ORCHESTRATOR, { card: 'w/A2' })]).picked, null, 'a line naming another task');
});

const said = { id: 'm1', ts: at(15), kind: 'item-message', data: { key: 'w/A1', text: 'One more thing' }, reply: null };
const answer = (lines, agents) => {
  const board = built({ lines, events: [said], delivered: { since: at(0), events: { m1: at(16) } }, agents });
  return { state: board.threadViews['w/A1'].find((m) => m.eventId === 'm1').state, waits: orchestratorWaits(board).filter((w) => w.kind === 'reply').length };
};

test("an agent's or the board's line answers none of the owner's words; the orchestrator's does", () => {
  for (const other of [cancelled(20), line(20, BOARD), line(20, BUILDER)]) assert.deepEqual(answer([other]), { state: 'waiting', waits: 1 });
  assert.deepEqual(answer([line(20, ORCHESTRATOR)]), { state: 'answered', waits: 0 });
  assert.deepEqual(answer([line(20, ORCHESTRATOR, { kind: 'hub', line: 'resumed' })]), { state: 'answered', waits: 0 }, 'an action of the orchestrator answers');
  assert.deepEqual(answer([line(20, null)]), { state: 'answered', waits: 0 });
});

test("a builder's judgment calls answer none of the owner's words", () => {
  const agents = { A1: { main: { kind: 'claude', started: at(10), done: at(20), calls: [{ text: 'Went quiet', at: at(19) }] } } };
  assert.equal(answer([], agents).state, 'waiting');
});
