// shared/run-log.mjs: every reader of an agent run's log, through its Claude stream-json and Codex plain-text adapters.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tempDir } from './temp-dir.mjs';
import { ADAPTERS, AGENT_LOG, lastResult, lastSteps, launchedAt, logName, logsDir, readTail, sessionId } from './run-log.mjs';

const dir = tempDir('run-log-');
const write = (name, lines) => { const file = path.join(dir, name); fs.writeFileSync(file, lines.join('\n') + '\n'); return file; };
const event = (e) => JSON.stringify(e);
const assistant = (ts, content, parent = null) => event({ type: 'assistant', timestamp: ts, parent_tool_use_id: parent, message: { content } });
const CODEX = ['OpenAI Codex v0.50.0 (research preview)', '--------', 'workdir: /wt', 'model: gpt-5', 'session id: 0199-codex', '--------', 'user', 'Build it.'];

test('logsDir is the one logs folder, under the home it is given or the running one', () => {
  assert.equal(logsDir('/h'), path.join('/h', '.claude', 'kickflip', 'logs'));
  assert.equal(logsDir(), path.join(process.env.HOME, '.claude', 'kickflip', 'logs'));
});

test("a run's log name carries its role, card id and launch time, which launchedAt reads back and AGENT_LOG matches", () => {
  const at = new Date('2026-12-09T10:11:12.345Z');
  const name = logName('builder', 'T-12', at);
  assert.equal(name, 'builder-T-12-2026-12-09T10-11-12-345Z.log');
  assert.equal(launchedAt(name), at.getTime());
  assert.ok(Number.isNaN(launchedAt('hub-orchestrator.log')));
  assert.ok(AGENT_LOG.test(name));
  assert.ok(!AGENT_LOG.test('script-1.log'));
});

test("each adapter names the session from its own line: Claude's init event, Codex's banner", () => {
  assert.equal(ADAPTERS.claude.session(event({ type: 'system', subtype: 'init', session_id: 'c1' })), 'c1');
  assert.equal(ADAPTERS.claude.session('session id: x'), null);
  assert.equal(ADAPTERS.codex.session('session id: 0199-codex'), '0199-codex');
  assert.equal(ADAPTERS.codex.session(event({ session_id: 'c1' })), null);
});

test("sessionId reads the session a log names, a Claude run's or a Codex run's, else null", () => {
  assert.equal(sessionId(write('c.log', ['warning on stderr', event({ type: 'system', subtype: 'init', session_id: 'c1' })])), 'c1');
  assert.equal(sessionId(write('x.log', CODEX)), '0199-codex');
  assert.equal(sessionId(write('none.log', ['nothing'])), null);
  assert.equal(sessionId(path.join(dir, 'gone.log')), null);
});

test("lastResult is a Claude log's newest result event, else null", () => {
  assert.deepEqual(lastResult(write('r.log', [event({ type: 'result', is_error: false, result: 'one' }), event({ type: 'assistant' }), event({ type: 'result', is_error: true, result: 'two' })])), { type: 'result', is_error: true, result: 'two' });
  assert.equal(lastResult(write('nr.log', CODEX)), null);
});

test("lastSteps reads a Claude log's text and tool calls, oldest first, backward across chunks", async () => {
  const lines = [event({ type: 'system', subtype: 'init', session_id: 'c1' })];
  for (let i = 0; i < 400; i++) lines.push(assistant(`t${i}`, [{ type: 'text', text: `step ${i} ${'x'.repeat(1000)}` }]));
  lines.push(assistant('sub', [{ type: 'text', text: 'a subagent' }], 'toolu_1'));
  lines.push(assistant('last', [{ type: 'tool_use', name: 'mcp__kickflip__builder_progress', input: { phase: 'building', text: 'Writing' } }]));
  const steps = await lastSteps(write('long.log', lines), 3);
  assert.deepEqual(steps.map((s) => s.at), ['t398', 't399', 'last']);
  assert.deepEqual(steps[2], { at: 'last', tool: 'kickflip builder_progress', arg: 'Writing' });
  assert.equal(await lastSteps(path.join(dir, 'gone.log'), 3), null);
});

test("lastSteps reads a Codex log's plain text, each non-blank line a step", async () => {
  assert.deepEqual(await lastSteps(write('codex.log', [...CODEX, '', 'exec bash -lc "npm test"', 'tests pass']), 3, 'codex'), [
    { at: null, text: 'Build it.' },
    { at: null, text: 'exec bash -lc "npm test"' },
    { at: null, text: 'tests pass' },
  ]);
});

test("readTail gives a log's last bytes from a whole line, whether it was cut, and its size; null when it is gone", async () => {
  const file = write('tail.log', ['first line', 'second line', 'third']);
  assert.deepEqual(await readTail(file, 1024), { text: 'first line\nsecond line\nthird\n', truncated: false, size: 29 });
  assert.deepEqual(await readTail(file, 15), { text: 'third\n', truncated: true, size: 29 });
  assert.equal(await readTail(path.join(dir, 'gone.log')), null);
});
