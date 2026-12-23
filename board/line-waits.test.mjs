// [One table says which waits and events wake the orchestrator](../docs/adr/2026-12-23-0900-one-table-says-which-waits-and-events-wake-the-orchestrator.md)
// A red status line whose kind names a wait reads waiting… then thinking… while that wait is open.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { buildBoard } from './domain.mjs';
import { hubLine } from './hub-lines.mjs';

const at = (minute) => `2026-12-23T10:${String(minute).padStart(2, '0')}:00.000Z`;
const status = (minute, line, inputs) => ({ ts: at(minute), who: 'claude', kind: 'hub', line, ...hubLine(line, inputs) });
const refused = (minute) => status(minute, 'build-refused', { why: 'no repo' });
const denied = (minute) => status(minute, 'tool-denied', { tool: 'Bash', input: {}, reason: 'No' });
const viewed = (lines, { topic = null, item = {}, try: builds = undefined } = {}) => {
  const built = buildBoard({ now: Date.parse(at(59)), owner: {}, events: [], working: {}, delivered: {}, topic, try: builds, threads: { 'w/A1': lines },
    files: [{ slug: 'w', agents: {}, itemFile: { internal: true, items: [{ id: 'A1', title: 'One', created: at(0), sorted_at: at(0), lane: 'todo', phase: 'ready', ...item }] } }] });
  return { waits: built.items[0].waits.map((w) => w.kind), thread: built.threadViews['w/A1'] };
};
const states = ({ thread }) => thread.filter((m) => m.line).map((m) => [m.line, m.state ?? null, m.wait ?? null]);

test('the newest line of a wait reads waiting, then working once its task is the one the orchestrator is on, and nothing once the wait is over', () => {
  const open = viewed([refused(5), refused(8)]);
  assert.deepEqual(open.waits, ['refused']);
  assert.deepEqual(states(open), [['build-refused', null, null], ['build-refused', 'waiting', 'refused']]);
  assert.deepEqual(states(viewed([refused(8)], { topic: { key: 'w/A1', since: at(9) } })), [['build-refused', 'working', 'refused']]);
  assert.deepEqual(states(viewed([refused(8)], { item: { lane: 'done', phase: undefined, closed_at: at(9) } })), [['build-refused', null, null]]);
});

test('a line that names no wait reads neither, whatever waits are open', () => {
  assert.deepEqual(states(viewed([denied(7), refused(8)])), [['tool-denied', null, null], ['build-refused', 'waiting', 'refused']]);
});

test("a failed build's line reads waiting until the orchestrator writes on the task, and a port left answering reads neither", () => {
  const failed = { try: { kind: 'web', cards: { 'w/A1': { state: 'failed', at: at(5), since: at(4), script: true, ahead: 1 } } } };
  const lines = [status(5, 'run-failed', { code: 7, why: 'no such command' }), status(6, 'port-left', { port: 8501 })];
  const open = viewed(lines, failed);
  assert.deepEqual(open.waits, ['build-failed']);
  assert.deepEqual(states(open), [['run-failed', 'waiting', 'build-failed'], ['port-left', null, null]]);
  const wrote = { ts: at(7), who: 'claude', text: 'Fixed it', actor: { role: 'orchestrator' } };
  assert.deepEqual(states(viewed([...lines, wrote], failed)), [['run-failed', null, null], ['port-left', null, null]]);
});

test('the page draws the state after the line', () => {
  const context = vm.createContext({ location: { hostname: 'mac.ts.net', host: 'mac.ts.net:443' }, navigator: { onLine: true }, setTimeout, clearTimeout, AbortController });
  for (const file of ['ui-icon-text.js', 'ui.js', 'draft-box.js', 'ui-links.js', 'ui-enums.js', 'ui-progress-bar.js', 'ui-try.js', 'ui-card-actions.js', 'ui-cards.js', 'ui-threads.js', 'ui-markdown.js']) {
    vm.runInContext(fs.readFileSync(new URL(`./public/${file}`, import.meta.url), 'utf8'), context);
  }
  const drawn = (options) => context.BoardUI.threadMessages(viewed([refused(8)], options).thread);
  assert.match(drawn({}), /waiting…/);
  assert.match(drawn({ topic: { key: 'w/A1', since: at(9) } }), /thinking…/);
  assert.doesNotMatch(drawn({ item: { lane: 'done', phase: undefined, closed_at: at(9) } }), /waiting…|thinking…/);
});
