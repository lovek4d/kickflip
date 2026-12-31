// [A task's agents say who it is with, and no phase does](../docs/adr/2026-12-30-1922-a-tasks-agents-say-who-it-is-with-and-no-phase-does.md)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildBoard } from './domain.mjs';
import { plannerOn } from './planner-turn.mjs';

const at = (minute) => `2026-12-30T10:${String(minute).padStart(2, '0')}:00.000Z`;
const card = (more = {}) => ({ lane: 'todo', storedPhase: 'discussing', briefs: [], agents: [], ...more });
const owed = (kind, more = {}) => ({ kind, at: at(1), ...more });
const written = (kind, more = {}) => owed(kind, { brief: { heading: 'Brief', text: 'x', at: at(2) }, ...more });
const run = (kind, more = {}) => ({ name: 'main', kind, started: at(3), done: null, ...more });
const asked = (state = 'open', agent = 'main') => ({ state, asked_by: { role: 'planner', run: { key: 'w/A1', agent, label: 'Grill' } } });

test('a task in conversation is with the planner whose brief it holds, that runs or is to resume, or whose question is open', () => {
  for (const kind of ['grill', 'prototype']) {
    /** @type {Record<string, [any, any[]?]>} */
    const rows = {
      'a brief owed': [card({ briefs: [owed(kind)] })],
      'a brief written': [card({ briefs: [written(kind)] })],
      'a planner at work': [card({ agents: [run(kind)] })],
      'a planner to resume': [card({ agents: [run(kind, { done: at(4), pause: { cause: 'usage' } })] })],
      'its question open': [card({ agents: [run(kind, { done: at(4) })] }), [asked()]],
      'its question answered with a new round': [card({ agents: [run(kind, { done: at(4) })] }), [asked('requested')]],
    };
    for (const [name, [it, questions = []]] of Object.entries(rows)) assert.equal(plannerOn(it, questions), kind, name);
  }
});

test("a task is with no planner once its round is over, past its conversation, or for another's work beside it", () => {
  /** @type {Record<string, [any, any[]?]>} */
  const rows = {
    'nothing asked': [card()],
    'a round over': [card({ agents: [run('grill', { done: at(4) })] }), [asked('answered')]],
    "the orchestrator's own question": [card({ agents: [run('grill', { done: at(4) })] }), [{ state: 'open', asked_by: { role: 'orchestrator' } }]],
    "a question of a planner beside the build": [card({ agents: [run('grill', { done: at(4) })] }), [asked('open', 'grill-1')]],
    staged: [card({ storedPhase: 'staging', briefs: [owed('grill')] })],
    'past Todo': [card({ lane: 'progress', briefs: [owed('grill')] })],
    "a reader the orchestrator sent": [card({ briefs: [owed('reader')], agents: [run('reader', { name: 'reader-1', beside: true })] })],
    "the owner's skill": [card({ briefs: [owed('reader', { skill: 'tidy', own: true })], agents: [run('reader', { skill: 'tidy' })] })],
  };
  for (const [name, [it, questions = []]] of Object.entries(rows)) assert.equal(plannerOn(it, questions), null, name);
});

test('a task filed for a reader is with it, and one written for a reader from before the kinds were one too', () => {
  assert.equal(plannerOn(card({ briefs: [written('reader', { own: true })] }), []), 'reader');
  assert.equal(plannerOn(card({ agents: [run('research')] }), []), 'reader');
});

test("the owner is offered a task's Start only while no planner has it, and its stage reads discussing throughout", () => {
  const shown = (item = {}, agents = {}, owner = {}) => {
    const it = buildBoard({ now: Date.parse(at(30)), events: [], owner, working: {}, prs: {}, files: [{ slug: 'w', agents: { A1: agents }, itemFile: { internal: true, items: [
      { id: 'A1', title: 'feat: one', lane: 'todo', phase: 'discussing', talked_at: at(0), waits_on_owner: { on: 'implement', at: at(0) }, ...item }] } }] }).items[0];
    return [it.phase, it.action?.kind ?? null];
  };
  assert.deepEqual(shown(), ['discussing', 'implement']);
  assert.deepEqual(shown({ briefs: [written('grill')] }), ['discussing', null], 'a brief about to launch');
  assert.deepEqual(shown({}, { main: { kind: 'prototype', started: at(3) } }), ['discussing', null], 'a planner at work');
  assert.deepEqual(shown({ briefs: [written('reader', { own: true })] }), ['discussing', null], 'its own reader');
  assert.deepEqual(shown({ briefs: [written('reader')] }), ['discussing', 'implement'], 'a reader beside it');
});
