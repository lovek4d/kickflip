// A failed build waits on the orchestrator until it writes on the task or a newer build starts, web and app alike.
// docs/adr/2026-12-23-0345-one-build-button-carries-a-tasks-build.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildBoard, orchestratorWaits } from './domain.mjs';
import { waitsStep } from './wait-step.mjs';
import { WAIT_KINDS } from './wait-kinds.mjs';

const at = (m) => new Date(Date.parse('2026-12-23T10:00:00Z') + m * 60000).toISOString();
const failedRun = { state: 'failed', at: at(0), since: at(-5), sha: 'abcdef1', head: 'abcdef123', ahead: 1, script: true };
// The line the hub posts as the build fails, just after its run is stored.
const failedLine = { ts: at(0.1), who: 'claude', kind: 'hub', line: 'run-failed', text: 'Build failed (exit 7)', fault: true, actor: { role: 'hub' } };
/** @param {{kind?: string, run?: any, thread?: any[], item?: any, agents?: any, events?: any[], working?: any}} [on] @returns {any[]} */
function waits({ kind = 'web', run = failedRun, thread = [failedLine], item = {}, agents = {}, events = [], working = {} } = {}) {
  const board = buildBoard({ now: Date.parse(at(60)), owner: {}, events, threads: { 'w/A1': thread }, working, try: { kind, cards: { 'w/A1': run } },
    files: [{ slug: 'w', agents, itemFile: { internal: true, items: [{ id: 'A1', title: 'One', lane: 'progress', ...item }] } }] });
  return orchestratorWaits(board).filter((w) => w.kind === 'build-failed');
}

test('a failed build opens one wait from when it failed, which wakes the orchestrator at once, on a web board and an app board', () => {
  for (const kind of ['web', 'app']) {
    const [wait, ...more] = waits({ kind });
    assert.deepEqual([wait.since, wait.owed, wait.picked, more.length], [at(0), at(0), null, 0], kind);
    const step = waitsStep([], [wait], new Date(at(1)));
    assert.deepEqual([step.waking.map((w) => w.kind), step.quiet], [['build-failed'], []], "the board's own failure line picks nothing up");
    assert.equal(step.waits[0].step, WAIT_KINDS['build-failed'].step);
    assert.match(wait.next, /Build failed line in its thread/);
  }
});

test('the wait holds in every open lane, on a task the orchestrator stalled and under a paused builder', () => {
  const builder = { A1: { main: { kind: 'claude', started: at(-30) } } };
  assert.equal(waits({ item: { lane: 'todo', phase: 'discussing' } }).length, 1);
  assert.equal(waits({ item: { stalled: { at: at(-10), reason: 'the owner tests it' } } }).length, 1);
  assert.equal(waits({ item: { paused: true }, agents: builder })[0].owed, at(0));
});

test("only the orchestrator's own word after the failure ends the wait", () => {
  const line = (m, role, more = {}) => ({ ts: at(m), who: 'claude', text: 'A line', actor: { role }, ...more });
  for (const role of ['hub', 'board', 'builder', 'owner']) assert.equal(waits({ thread: [failedLine, line(1, role)] }).length, 1, role);
  assert.equal(waits({ thread: [line(-1, 'orchestrator'), failedLine] }).length, 1, 'one written before it failed');
  assert.equal(waits({ thread: [failedLine, line(1, 'orchestrator', { who: 'Jamie', via: 'github' })] }).length, 1, "a person's message it relayed");
  assert.equal(waits({ thread: [failedLine, line(1, 'orchestrator')] }).length, 0);
  const ask = { id: 'e1', ts: at(-2), kind: 'item-message', data: { key: 'w/A1', text: 'Try it' }, reply: { at: at(2), text: 'Fixed' } };
  assert.equal(waits({ events: [ask] }).length, 0, 'a reply on the task');
});

test('a newer build ends the wait as it starts, and a build that is up or killed holds none', () => {
  for (const state of ['running', 'ready', undefined]) assert.equal(waits({ run: { ...failedRun, state, at: at(5) } }).length, 0, String(state));
  assert.equal(waits({ run: { ...failedRun, at: at(20) }, thread: [failedLine, { ts: at(1), who: 'claude', text: 'Fixed it', actor: { role: 'orchestrator' } }] })[0].since, at(20), 'a newer failure opens its own');
});

test('a port left answering opens no wait', () => {
  const left = { ts: at(0), who: 'claude', kind: 'hub', line: 'port-left', text: 'Port 8501 still answers after its build was stopped', fault: true, actor: { role: 'hub' } };
  assert.equal(waits({ run: { ...failedRun, state: undefined }, thread: [left] }).length, 0);
});
