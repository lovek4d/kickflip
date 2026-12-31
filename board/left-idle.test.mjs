// [A turn never ends on a task left owing nobody](../docs/adr/2026-12-23-0905-a-turn-never-ends-on-a-task-left-owing-nobody.md)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildBoard } from './domain.mjs';
import { leftThisTurn, standingOf } from './left-idle.mjs';

const at = (minute) => `2026-12-23T10:${String(minute).padStart(2, '0')}:00.000Z`;
const card = (item = {}) => ({ id: 'A1', title: 'One', created: at(0), sorted_at: at(0), phase: 'discussing', lane: 'todo', ...item });
const wrote = (minute, more = {}) => ({ ts: at(minute), who: 'claude', actor: { role: 'orchestrator' }, text: 'Here is what I think.', ...more });
const leftIdle = ({ item = {}, lines = [wrote(10)], agents = {}, events = [], owner = {} } = {}) => buildBoard({ now: Date.parse(at(59)), owner, events, working: {}, delivered: {},
  threads: { 'w/A1': lines }, files: [{ slug: 'w', agents: { A1: agents }, itemFile: { internal: true, items: [card(item)] } }] }).items.find((i) => i.key === 'w/A1').leftIdle;

test('a Todo task the orchestrator wrote on last and left owing nobody is left idle, from when it wrote', () => {
  assert.equal(leftIdle(), at(10));
  assert.equal(leftIdle({ lines: [wrote(5), wrote(10)] }), at(10));
  const answered = { id: 'm1', ts: at(6), kind: 'item-message', data: { key: 'w/A1', text: 'And mobile?' }, reply: { at: at(12), md: 'It stacks.' } };
  assert.equal(leftIdle({ lines: [], events: [answered] }), at(12), 'a reply to a message is its writing too');
});

test('a task with a Start, Done, question, block, running or due agent, or reply asked of the owner is not', () => {
  const mark = (on) => ({ waits_on_owner: { on, at: at(10), phase: 'discussing', lane: 'todo' } });
  const question = { id: 'q1', topic: 'item:w/A1', question: 'Which?', options: [{ id: 'a', label: 'A' }], asked_at: at(10) };
  const cases = {
    'a Start': { item: mark('implement') },
    'a Done': { item: mark('close') },
    'a question': { owner: { items: [question] } },
    'a condition': { item: { blocked_until: 'the API ships' } },
    "the owner's block": { item: { held: true } },
    'a running agent': { agents: { grill: { kind: 'grill', started: at(58) } } },
    'a brief owed': { item: { briefs: [{ kind: 'grill', at: at(10) }] } },
    'a brief about to launch': { item: { briefs: [{ kind: 'grill', at: at(9), brief: { heading: 'Brief', text: 'x', at: at(10) } }] } },
    'a recommended reply': { item: { recommends: [{ id: 'r1', source: 'slack', at: at(10), url: 'https://acme.slack.com/x', message: 's1' }] } },
    'a stall': { item: { stalled: { reason: 'Needs a call', at: at(10) } } },
  };
  for (const [name, more] of Object.entries(cases)) assert.equal(leftIdle(more), null, name);
});

test('a task past Todo, staged, ready or waiting on the orchestrator is not', () => {
  for (const item of [{ lane: 'progress' }, { lane: 'done', closed_at: at(20) }, { phase: 'staging', staged_at: at(3) }, { phase: 'ready' }, { visual_requests: [{ id: 'e1', at: at(8) }] }]) {
    assert.equal(leftIdle({ item }), null, JSON.stringify(item));
  }
});

test("only the orchestrator's own writing counts, and only while nobody wrote after it", () => {
  assert.equal(leftIdle({ lines: [] }), null, 'nothing written');
  assert.equal(leftIdle({ lines: [wrote(10), wrote(11, { who: 'Grill planner', actor: { role: 'grill' } })] }), null, 'a planner after it');
  assert.equal(leftIdle({ lines: [wrote(10, { kind: 'hub', line: 'pulled', text: 'Moved' })] }), null, 'a status line the board wrote');
  assert.equal(leftIdle({ lines: [wrote(10, { command: 'related', text: 'Related to', card: 'w/A2' })] }), null, 'a line naming another task');
  assert.equal(leftIdle({ lines: [wrote(10), wrote(11, { who: 'board', actor: { role: 'board' } })] }), at(10), "the board's own line after it");
});

// [A bell pushes one summary each time its task goes idle](../docs/adr/2026-12-23-1015-a-bell-pushes-one-summary-each-time-its-task-goes-idle.md)
test("a built card stands with whoever has it now: the orchestrator's wait first, then its work, then the owner", () => {
  const stands = (more) => standingOf({ lane: 'review', waitsOn: null, waits: [], briefs: [], agents: [], plannerQueued: false, blocked: false, action: null, ...more });
  const action = { kind: 'merge' };
  const owed = { kind: 'calls', since: at(1), owed: at(1) };
  assert.equal(stands({ action, waits: [owed] }), 'orchestrator');
  assert.equal(stands({ lane: 'done', waits: [owed] }), 'orchestrator', "a message on a Done task");
  assert.equal(stands({ lane: 'done' }), 'done');
  assert.equal(stands({ waitsOn: 'review' }), 'work', "a teammate's review");
  assert.equal(stands({ action, landLine: { tone: 'live' } }), 'work', 'a land under way');
  assert.equal(stands({ action, merging: true }), 'work');
  assert.equal(stands({ action, agents: [{ kind: 'claude', started: at(1), done: at(2), rerun: { at: at(3) } }] }), 'work', 'a build about to resume');
  assert.equal(stands({ action, waits: [{ ...owed, owed: null }] }), 'owner', "a wait in another's hands");
  assert.equal(stands({ waitsOn: 'owner' }), 'owner', "a builder's question put to them");
  assert.equal(stands({ waitsOn: 'owner', blocked: true }), 'work');
  assert.equal(stands({ lane: 'todo', storedPhase: 'ready' }), 'work', 'waiting for a slot');
  assert.equal(stands({ lane: 'todo', storedPhase: 'discussing' }), 'nobody');
});

test('the ending turn holds only what it left itself, from the wake that began it', () => {
  const items = [{ key: 'w/A1', ref: 'A1', leftIdle: at(5) }, { key: 'w/A2', ref: 'A2', leftIdle: at(20) }, { key: 'w/A3', ref: 'A3', leftIdle: null }];
  const keys = (watcher) => leftThisTurn(items, watcher).map((i) => i.key);
  assert.deepEqual(keys({ since: at(1), woke_at: at(10) }), ['w/A2']);
  assert.deepEqual(keys({ since: at(30), last_wake: at(10) }), ['w/A2'], 'a watcher relaunched within the turn');
  assert.deepEqual(keys({ since: at(1) }), ['w/A1', 'w/A2'], 'the first turn');
  assert.deepEqual(keys(null), []);
});
