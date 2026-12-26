// [Every agent is a row in one table, and one command stops any of them](../docs/adr/2026-12-25-0045-every-agent-is-a-row-in-one-table-and-one-command-stops-any-of-them.md)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AGENT_KINDS, BRIEF_KINDS, BRIEF_WORD, PLANNER_PHASE, beside, briefingWords, builds, kindOf, liveWords, movesCard, plannerWord, plans, runWord } from './agent-kinds.mjs';

test('each kind of agent has a row that names it and says what it may do', () => {
  assert.deepEqual(Object.keys(AGENT_KINDS), ['builder', 'helper', 'lander', 'rebase', 'grill', 'prototype', 'reader']);
  for (const [kind, row] of Object.entries(AGENT_KINDS)) {
    for (const words of ['name', 'title', 'log', 'role']) assert.ok(row[words], `${kind} has its ${words}`);
    assert.ok([true, false, 'if asked'].includes(row.writes), `${kind} says whether it writes`);
    if (row.plans) assert.equal(row.writes, false, `${kind} plans, so it writes no code`);
  }
});

test('the planners, their phases, their words and the kinds the orchestrator briefs are read off the rows', () => {
  assert.deepEqual(Object.keys(AGENT_KINDS).filter((kind) => plans({ kind })), ['grill', 'prototype', 'reader']);
  assert.deepEqual(PLANNER_PHASE, { grill: 'grilling', prototype: 'prototyping', reader: 'reading' });
  assert.deepEqual(BRIEF_KINDS, ['grill', 'prototype', 'reader']);
  assert.deepEqual(BRIEF_WORD, { grill: 'briefing grill', prototype: 'briefing prototype', reader: 'briefing reader' });
  assert.deepEqual(['grill', 'visual', 'research', 'skill', 'claude'].map(plannerWord), ['grilling', 'reading', 'reading', 'reading', undefined]);
});

test("a task's live status reads an owed brief's words, then a run's word or the owner's skill's name, each with an ellipsis", () => {
  assert.deepEqual(BRIEF_KINDS.map(briefingWords), ['briefing grill…', 'briefing prototype…', 'briefing reader…']);
  assert.deepEqual([{ kind: 'grill' }, { kind: 'prototype' }, { kind: 'reader' }, { kind: 'reader', skill: 'grill-me' }, { kind: 'research' }].map(liveWords),
    ['grilling…', 'prototyping…', 'reading…', 'running /grill-me…', 'reading…']);
  assert.equal(runWord({ kind: 'reader', skill: 'grill-me' }), 'running /grill-me', 'which leads its status lines too');
});

test("a run's record names its row: its own kind, a lander by its agent, a rebase run by its label, and any provider's build a builder", () => {
  assert.equal(kindOf({ kind: 'claude' }, 'lander'), 'lander');
  assert.equal(kindOf({ kind: 'claude', label: 'Rebase' }), 'rebase');
  for (const kind of ['claude', 'codex', 'install', 'opus', null, undefined]) {
    assert.equal(kindOf({ kind, label: 'Builder' }), 'builder', String(kind));
    assert.deepEqual([plans({ kind }), builds({ kind }), movesCard({ kind })], [false, true, true], String(kind));
  }
  assert.deepEqual([movesCard({ kind: 'helper' }), movesCard({ kind: 'helper', writes: true }), movesCard({ kind: 'grill' })], [false, true, false]);
});

test('a kind the reader replaced keeps what its records say of it', () => {
  assert.deepEqual(['research', 'reviewer', 'skill', 'visual'].map((kind) => [kindOf({ kind }), plans({ kind }), beside({ kind })]), [['reader', true, false], ['reader', true, true], ['reader', true, true], ['reader', true, true]]);
});
