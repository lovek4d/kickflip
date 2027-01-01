// [The logo's arrows show the state](../docs/adr/2026-12-26-0700-the-logos-arrows-show-the-state.md)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildBoard, withHub } from './domain.mjs';
import { boardHold } from './board-hold.mjs';
import { needsAnswer } from './needs.mjs';
import { boardDoing, readNeeds } from '../hub/home.mjs';
import { heldFor, usageGate } from '../shared/usage-gate.mjs';
import { FOREVER } from '../hub/duration.mjs';

const NOW = Date.parse('2026-12-20T12:00:00.000Z');
const at = (min) => new Date(NOW - min * 60_000).toISOString();
const usage = (used) => ({ five_hour: { used_percentage: used, resets_at: at(-120), state: 'live' } });
const gate = (more) => usageGate(/** @type {any} */ ({ now: NOW, ...more }));
const FREE = gate({});
const BUSY = gate({ machine: { state: 'busy', since: at(5) } });
const PAUSED = gate({ hubPause: FOREVER });
const holdsOf = (g, launch = {}) => ({ hostBusy: g.machine.state === 'busy', launch: { pausing: Object.fromEntries(['claude', 'codex'].map((kind) => [kind, heldFor(g, kind)])), ...launch } });

const ready = (id, more = {}) => ({ id, title: `feat: ${id}`, phase: 'ready', created: at(90), ready_at: at(60), ...more });
const card = (id, more = {}) => ({ id, title: `feat: ${id}`, lane: 'progress', created: at(90), ...more });
const run = { kind: 'claude', label: 'Builder', started: at(30), session: { id: 's1', pid: 1, log: 's1.log' } };
const RUNS = { alive: { 'w/B1': true }, agents: { B1: { main: run } } };
const board = (g, items, { agents = {}, hub = {}, launch = {}, ...more } = {}) => withHub(
  buildBoard({ now: NOW, fromWaves: false, events: [], threads: {}, ...holdsOf(g, launch), files: [{ slug: 'w', agents, itemFile: { internal: true, repo: 'o/r', items } }], ...more }),
  { now: NOW, listen: 'listening', busy: false, ...hub });
const heldBy = (...args) => /** @type {any} */ (board)(...args).heldBy;
const doing = (...args) => boardDoing(readNeeds(needsAnswer(/** @type {any} */ (board)(...args))), { state: 'up', listen: 'listening' });

test('a busy or paused host that holds nothing leaves the board idle, or working while an agent runs on', () => {
  for (const g of [BUSY, PAUSED]) {
    assert.equal(doing(g, []), 'idle');
    assert.equal(doing(g, [{ id: 'N1', title: 'Not ready' }]), 'idle');
  }
  assert.equal(doing(BUSY, [card('B1')], RUNS), 'working');
  assert.equal(doing(FREE, [ready('R1')]), 'idle', 'a start nothing holds is on its way');
});

// [A busy host holds only heavy work](../docs/adr/2026-12-31-2350-a-busy-host-holds-only-heavy-work.md)
test('one start a pause keeps back is paused, beside a running agent too, and a busy host keeps none back', () => {
  assert.equal(doing(BUSY, [ready('R1')]), 'idle');
  assert.equal(doing(PAUSED, [ready('R1')]), 'paused');
  assert.equal(doing(PAUSED, [ready('R1'), card('B1')], RUNS), 'paused');
});

test('a ready task that waits for a slot or for what blocks it is not held by the pause', () => {
  assert.equal(heldBy(PAUSED, [ready('R1'), card('B1')], { ...RUNS, launch: { cap: 1 } }), null);
  assert.equal(heldBy(PAUSED, [ready('R1'), card('B1')], { ...RUNS, launch: { cap: 2 } }), 'paused');
  assert.equal(heldBy(PAUSED, [ready('R1', { blocked_until: 'the release is out' })]), null);
  assert.equal(heldBy(PAUSED, [ready('R1')], { launch: { hold: ['w/R1'] } }), null, 'one the triage holds');
});

test('a bumped task is held by a pause like any other', () => {
  const events = [{ id: 'b1', ts: at(3), kind: 'card-bump', data: { key: 'w/R1' } }];
  assert.equal(heldBy(PAUSED, [ready('R1')], { events }), 'paused');
});

test('a run a pause stopped is held until its pause ends, and one still stopping runs', () => {
  const stopped = (pause) => ({ agents: { B1: { main: { ...run, pause: { cause: 'usage', words: 'usage limit', at: at(9), ...pause } } } } });
  assert.equal(heldBy(gate({ claude: usage(95) }), [card('B1')], stopped({ paused: at(8) })), 'paused');
  assert.equal(heldBy(FREE, [card('B1')], stopped({ paused: at(8), until: at(-60) })), 'paused', 'its own limit has yet to reset');
  assert.equal(heldBy(PAUSED, [card('B1')], { ...stopped({}), alive: RUNS.alive }), null);
});

test('a land a pause holds back is held, and one that lands is not', () => {
  const landing = (step) => board(FREE, [card('B1')]).items.map((it) => ({ ...it, land: { hold: { step } } }));
  const held = (g, step) => boardHold(landing(step), holdsOf(g), []);
  assert.deepEqual([held(PAUSED, 'held'), held(PAUSED, 'running')], ['paused', null]);
});

test('a test run that waits for the host to ease is held', () => {
  const busyLine = { ts: at(1), who: 'claude', kind: 'status', live: true, hostBusy: true, text: 'waiting: the host is busy' };
  const tests = (lines) => ({ ...RUNS, threads: { 'w/B1': lines } });
  assert.equal(heldBy(BUSY, [card('B1')], tests([busyLine])), 'busy');
  assert.equal(heldBy(BUSY, [card('B1')], tests([busyLine, { ts: at(0), who: 'claude', kind: 'status', text: 'Building: on' }])), null, 'it went on');
  assert.equal(heldBy(FREE, [card('B1')], tests([busyLine])), null, 'the host eased');
  assert.equal(heldBy(gate({ hubPause: FOREVER, machine: { state: 'busy', since: at(5) } }), [card('B1'), ready('R1')], tests([busyLine])), 'busy', 'busy is above paused');
});

test('at the usage limit what waits on the orchestrator is held, and with no limit the same wait is not', () => {
  const events = [{ id: 'm1', ts: at(5), kind: 'item-message', data: { key: 'w/N1', text: 'Red?' }, reply: null }];
  const items = [{ id: 'N1', title: 'One' }];
  assert.equal(heldBy(FREE, items, { events, hub: { limitResets: at(-60) } }), 'paused');
  assert.equal(heldBy(FREE, items, { events }), null);
  assert.equal(heldBy(FREE, items, { hub: { limitResets: at(-60) } }), null, 'nothing waits');
});
