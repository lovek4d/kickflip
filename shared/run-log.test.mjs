// shared/run-log.mjs: every reader of an agent run's log, through its Claude stream-json and Codex plain-text adapters.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tempDir } from './temp-dir.mjs';
import { AGENT_KINDS } from '../board/agent-kinds.mjs';
import { ADAPTERS, AGENT_LOG, adapterOf, lastResult, lastSteps, launchedAt, logExitSignal, logName, logsDir, providerOf, readTail, runFigures, runLimit, sessionId, stepsSince, subagentsOf } from './run-log.mjs';

const dir = tempDir('run-log-');
const write = (name, lines) => { const file = path.join(dir, name); fs.writeFileSync(file, lines.join('\n') + '\n'); return file; };
const event = (e) => JSON.stringify(e);
const assistant = (ts, content, parent = null) => event({ type: 'assistant', timestamp: ts, parent_tool_use_id: parent, message: { content } });
const noIds = (steps) => steps.map(({ id, ...step }) => step);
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

test("AGENT_LOG matches the log of every kind of agent, a reader's among them, and of the kinds there were before", () => {
  for (const [kind, row] of Object.entries(AGENT_KINDS)) assert.ok(AGENT_LOG.test(logName(row.log, 'T-1')), `${kind}'s log`);
  for (const word of ['visual', 'reviewer', 'skill', 'intake']) assert.ok(AGENT_LOG.test(logName(word, 'T-1')), `a past ${word}'s log`);
  for (const name of ['script-1.log', 'kickflip-update-1.log', 'hub-orchestrator.log', 'land-0f8fad5b.log']) assert.ok(!AGENT_LOG.test(name), name);
});

// docs/adr/2026-12-18-2030-every-agent-run-keeps-its-figures-for-good.md
test("runFigures sums what each result used since the last, never the session's running total, and knows no cost without a result", async () => {
  const used = (costUSD) => ({ 'claude-opus-5-5': { inputTokens: 10, outputTokens: 20, cacheReadInputTokens: 30, cacheCreationInputTokens: 40, costUSD } });
  const result = (extra) => event({ type: 'result', duration_ms: 1000, total_cost_usd: 50, is_error: false, ...extra });
  const start = event({ type: 'system', subtype: 'init', cwd: '/wt/A1' });
  const figures = async (name, lines) => { const { ended, ...rest } = await runFigures(write(name, lines)); assert.ok(Date.parse(ended)); return rest; };
  assert.deepEqual(await figures('sum.log', [start, result({ model_usage_since_last_result: used(1) }), result({ model_usage_since_last_result: { ...used(0.5), other: used(0.25)['claude-opus-5-5'] } })]),
    { cost: 1.75, tokens: { input: 30, output: 60, cache_read: 90, cache_write: 120 }, ms: 2000, failure: null, result: true, cwd: '/wt/A1' });
  const none = await figures('none.log', [start]);
  assert.deepEqual([none.cost, none.tokens, none.ms, none.result], [null, null, null, false]);
  const crashed = write('crashed.log', [start]);
  logExitSignal(crashed, 'SIGSEGV');
  assert.equal((await runFigures(crashed)).failure, 'its process crashed');
  // A result that says nothing of its usage leaves the run's cost unknown, not short.
  const part = await figures('part.log', [start, result({ model_usage_since_last_result: used(1) }), result({ is_error: true, result: 'Broke' })]);
  assert.deepEqual([part.cost, part.ms, part.failure], [null, 2000, 'Broke']);
  assert.equal(await runFigures(path.join(dir, 'gone.log')), null);
  // An error's words are kept whole, for the thread's line to fold.
  const words = `${'x'.repeat(300)}\nmore`;
  assert.equal((await figures('long.log', [start, result({ is_error: true, result: words })])).failure, words);
});

test("each adapter names the session from its own line: Claude's init event, Codex's banner", () => {
  assert.equal(ADAPTERS.claude.session(event({ type: 'system', subtype: 'init', session_id: 'c1' })), 'c1');
  assert.equal(ADAPTERS.claude.session('session id: x'), null);
  assert.equal(ADAPTERS.codex.session('session id: 0199-codex'), '0199-codex');
  assert.equal(ADAPTERS.codex.session(event({ session_id: 'c1' })), null);
});

test("a record's kind reads through its provider's adapter: a legacy opus or sonnet kind and every non-Codex kind run as Claude", () => {
  assert.deepEqual(['claude', 'opus', 'sonnet', 'codex', 'grill', undefined].map(providerOf), ['claude', 'claude', 'claude', 'codex', 'grill', undefined]);
  assert.deepEqual(['claude', 'opus', 'grill', 'helper', 'install', undefined].map((k) => adapterOf(k)), Array(6).fill(ADAPTERS.claude));
  assert.equal(adapterOf('codex'), ADAPTERS.codex);
});

test('each adapter says whether its run resumes, the model it takes and which usage pauses it, in its own words', () => {
  assert.deepEqual([ADAPTERS.claude.resumes, ADAPTERS.codex.resumes], [true, false]);
  assert.deepEqual([ADAPTERS.claude.model, ADAPTERS.codex.model], ['opus', null]);
  const gate = { state: 'paused', used: 91.4, window: 'five_hour', resets_at: 'r1', pause_at: 90, codex: { past: false, used: 20, window: 'weekly', resets_at: 'r2' } };
  assert.deepEqual([ADAPTERS.claude.paused(gate), ADAPTERS.codex.paused(gate)], [true, false]);
  const codexPast = { ...gate, state: 'active', codex: { past: true, used: 92.2, window: 'weekly', resets_at: 'r2' } };
  assert.deepEqual([ADAPTERS.claude.paused(codexPast), ADAPTERS.codex.paused(codexPast)], [false, true]);
  assert.equal(ADAPTERS.claude.pauseWords(gate), "Work is paused: Claude's 5-hour usage is at 91%. Resumes at r1. The owner can tap Keep going on the Hub page.");
  assert.equal(ADAPTERS.codex.pauseWords(codexPast), 'Codex is paused: its weekly usage is at 92%, past the 90% line. Resumes at r2.');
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
  assert.deepEqual(steps.map((s) => s.at), ['t399', 'sub', 'last']);
  assert.deepEqual(noIds(steps)[1], { at: 'sub', lane: 'toolu_1', text: 'a subagent' }, "a subagent's step carries its lane");
  assert.deepEqual(noIds(steps)[2], { at: 'last', tool: 'kickflip builder_progress', arg: 'Writing' });
  assert.equal(await lastSteps(path.join(dir, 'gone.log'), 3), null);
});

test("a command and a text are read whole, and each step's id says where its line starts, so the steps before it read from there", async () => {
  const command = `echo ${'é'.repeat(5000)}`;
  const text = 'word '.repeat(2000).trim();
  const file = write('whole.log', [
    assistant('t1', [{ type: 'text', text: 'first' }]),
    assistant('t2', [{ type: 'tool_use', name: 'Bash', input: { command } }]),
    assistant('t3', [{ type: 'text', text }, { type: 'text', text: 'last' }]),
  ]);
  const newest = await lastSteps(file, 1);
  assert.deepEqual(noIds(newest), [{ at: 't3', text }, { at: 't3', text: 'last' }], "a line's steps come whole");
  assert.equal(new Set(newest.map((s) => s.id)).size, 2);
  const earlier = await lastSteps(file, 5, undefined, Number(newest[0].id.split(':')[0]));
  assert.deepEqual(noIds(earlier), [{ at: 't1', text: 'first' }, { at: 't2', tool: 'Bash', arg: command }]);
  assert.deepEqual(await lastSteps(file, 5, undefined, 0), []);
});

test("lastSteps reads a Codex log's plain text, each non-blank line a step but the launch's exit line", async () => {
  const codex = write('codex.log', [...CODEX, '', 'exec bash -lc "npm test"', 'tests pass']);
  logExitSignal(codex, 'SIGKILL');
  assert.deepEqual(noIds(await lastSteps(codex, 3, 'codex')), [
    { at: null, text: 'Build it.' },
    { at: null, text: 'exec bash -lc "npm test"' },
    { at: null, text: 'tests pass' },
  ]);
});

test("readTail gives a log's last bytes from a whole line, where they start, where the last line does, and its size; null when it is gone", async () => {
  const file = write('tail.log', ['first line', 'second line', 'third']);
  assert.deepEqual(await readTail(file, 1024), { text: 'first line\nsecond line\nthird\n', start: 0, line: 29, size: 29 });
  assert.deepEqual(await readTail(file, 15), { text: 'third\n', start: 23, line: 29, size: 29 });
  assert.equal(await readTail(path.join(dir, 'gone.log')), null);
  fs.appendFileSync(file, 'fou');
  assert.deepEqual(await readTail(file, 1024, { from: 29 }), { text: 'fou', start: 29, line: 29, size: 32 }, 'from a line on, one not ended yet too');
  assert.deepEqual(await readTail(file, 15, { from: 0 }), { text: 'third\nfou', start: 23, line: 29, size: 32 }, 'its end where more than fits came since');
  assert.deepEqual(await readTail(file, 15, { before: 23 }), { text: 'second line\n', start: 11, line: 23, size: 32 });
});

// [What an open task shows is synced](../docs/adr/2026-12-31-1700-what-an-open-task-shows-is-synced.md)
test('stepsSince reads the steps a log gained since a byte, each line once it is whole, and the whole log again once it was replaced', async () => {
  const say = (text) => assistant('t', [{ type: 'text', text }]);
  const file = write('since.log', [say('one'), say('two')]);
  const first = await stepsSince(file, 0, 200);
  assert.deepEqual([first.steps.map((s) => s.text), first.whole, first.end], [['one', 'two'], true, fs.statSync(file).size]);
  assert.deepEqual(await stepsSince(file, first.end, 200), { steps: [], end: first.end, whole: false });
  const three = say('three');
  fs.appendFileSync(file, three.slice(0, 20));
  assert.deepEqual(await stepsSince(file, first.end, 200), { steps: [], end: first.end, whole: false }, 'a line half written waits');
  // A tool's result no page shows, longer than one read takes.
  fs.appendFileSync(file, `${three.slice(20)}\n${event({ type: 'user', content: 'x'.repeat(600_000) })}\n`);
  const more = await stepsSince(file, first.end, 200);
  assert.deepEqual([more.steps.map((s) => s.text), more.whole, more.end], [['three'], false, fs.statSync(file).size]);
  assert.deepEqual(more.steps.map((s) => s.id), (await lastSteps(file, 1)).map((s) => s.id), 'its ids are the ones every read gives');
  assert.deepEqual([(await stepsSince(file, 0, 2)).steps.map((s) => s.text), (await stepsSince(file, 0, 2)).whole], [['two', 'three'], true]);
  fs.writeFileSync(file, `${say('anew')}\n`);
  const anew = await stepsSince(file, more.end, 200);
  assert.deepEqual([anew.steps.map((s) => s.text), anew.whole], [['anew'], true]);
  fs.writeFileSync(file, 'half', { flag: 'a' });
  assert.deepEqual((await stepsSince(file, anew.end, 5, 'codex')).steps, []);
  assert.deepEqual((await stepsSince(file, anew.end, 5, 'codex', { over: true })).steps.map((s) => s.text), ['half'], "a run that ended writes no more of its last line");
  assert.equal(await stepsSince(path.join(dir, 'gone.log'), 0, 5), null);
});

// A run's subagents as Claude's stream-json marks them: task_started (local_agent) names one by its Agent call's id,
// its own steps carry that id as parent_tool_use_id, task_progress counts it as it goes, and task_notification ends it.
const sys = (subtype, e) => event({ type: 'system', subtype, ...e });
const started = (id, description, at) => sys('task_started', { task_id: `a-${id}`, tool_use_id: id, description, subagent_type: 'general-purpose', task_type: 'local_agent', written_at: at });
const progress = (id, tokens, tools, ms, at) => sys('task_progress', { task_id: `a-${id}`, tool_use_id: id, description: 'Running Read', usage: { total_tokens: tokens, tool_uses: tools, duration_ms: ms }, written_at: at });
const ended = (id, status, tokens, tools, ms, at, more = {}) => sys('task_notification', { task_id: `a-${id}`, tool_use_id: id, status, usage: { total_tokens: tokens, tool_uses: tools, duration_ms: ms }, written_at: at, ...more });
const SUBAGENT_LOG = [
  sys('init', { session_id: 'c1' }),
  assistant('t1', [{ type: 'tool_use', name: 'Agent', input: { description: 'State pass', prompt: 'Read it all' } }]),
  started('toolu_a', 'State pass', 't1'),
  sys('task_started', { task_id: 'b1', tool_use_id: 'toolu_bash', description: 'npm test', task_type: 'local_bash', written_at: 't1' }),
  started('toolu_b', 'Phone pass', 't2'),
  assistant('t3', [{ type: 'tool_use', name: 'Read', input: { file_path: '/a.md' } }], 'toolu_a'),
  progress('toolu_a', 20000, 1, 3000, 't3'),
  assistant('t4', [{ type: 'tool_use', name: 'Grep', input: { pattern: 'mod' } }], 'toolu_b'),
  progress('toolu_b', 9000, 1, 2000, 't4'),
  sys('task_notification', { task_id: 'b1', tool_use_id: 'toolu_bash', status: 'failed', usage: null, written_at: 't5' }),
  sys('task_updated', { task_id: 'a-toolu_a', patch: { status: 'completed' }, written_at: 't6' }),
  ended('toolu_a', 'completed', 146000, 8, 433000, 't6', { handback_report: { text: 'The report is at passA.md.' } }),
  started('toolu_c', 'Release pass', 't7'),
  ended('toolu_c', 'failed', 4000, 2, 9000, 't8'),
];

test('lastSteps tags each subagent step with its lane, the Agent call that started it, and reads its start and end; background commands are no lane', async () => {
  const steps = noIds(await lastSteps(write('subs.log', SUBAGENT_LOG), 100));
  assert.deepEqual(steps, [
    { at: 't1', tool: 'Agent', arg: 'State pass' },
    { at: 't1', lane: 'toolu_a', start: 'State pass' },
    { at: 't2', lane: 'toolu_b', start: 'Phone pass' },
    { at: 't3', lane: 'toolu_a', tool: 'Read', arg: '/a.md' },
    { at: 't4', lane: 'toolu_b', tool: 'Grep', arg: 'mod' },
    { at: 't6', lane: 'toolu_a', end: 'done', tokens: 146000, tools: 8, ms: 433000, text: 'The report is at passA.md.' },
    { at: 't7', lane: 'toolu_c', start: 'Release pass' },
    { at: 't8', lane: 'toolu_c', end: 'failed', tokens: 4000, tools: 2, ms: 9000 },
  ]);
});

test("subagentsOf lists a run's subagents in start order with their state and totals, the latest progress while one runs", () => {
  const file = write('subs-of.log', SUBAGENT_LOG);
  assert.deepEqual(subagentsOf(file), [
    { lane: 'toolu_a', description: 'State pass', at: 't1', state: 'done', tokens: 146000, tools: 8, ms: 433000 },
    { lane: 'toolu_b', description: 'Phone pass', at: 't2', state: 'running', tokens: 9000, tools: 1, ms: 2000 },
    { lane: 'toolu_c', description: 'Release pass', at: 't7', state: 'failed', tokens: 4000, tools: 2, ms: 9000 },
  ]);
  assert.deepEqual(subagentsOf(file, { over: true }).map((s) => s.state), ['done', 'stopped', 'failed'], 'one with no end in a run that is over stopped with it');
  assert.deepEqual(subagentsOf(path.join(dir, 'gone.log')), []);
  assert.deepEqual(subagentsOf(write('codex-subs.log', CODEX)), []);
  assert.deepEqual(ADAPTERS.claude.subagents(file, { over: true }), subagentsOf(file, { over: true }), "Claude's adapter reads them");
  assert.deepEqual(ADAPTERS.codex.subagents(), [], 'a Codex run starts none');
});

test('subagentsOf reads a growing log from where it left off, and a failed subagent started again under its description reads retried', () => {
  const file = write('grow.log', SUBAGENT_LOG.slice(0, 5));
  assert.deepEqual(subagentsOf(file).map((s) => [s.description, s.state]), [['State pass', 'running'], ['Phone pass', 'running']]);
  fs.appendFileSync(file, SUBAGENT_LOG.slice(5).join('\n') + '\n');
  assert.deepEqual(subagentsOf(file).map((s) => [s.description, s.state]), [['State pass', 'done'], ['Phone pass', 'running'], ['Release pass', 'failed']]);
  fs.appendFileSync(file, [started('toolu_d', 'Release pass', 't9'), sys('task_updated', { task_id: 'a-toolu_b', patch: { status: 'killed' }, written_at: 't9' })].join('\n') + '\n');
  assert.deepEqual(subagentsOf(file).map((s) => [s.description, s.state]), [['State pass', 'done'], ['Phone pass', 'stopped'], ['Release pass', 'retried'], ['Release pass', 'running']]);
  fs.writeFileSync(file, SUBAGENT_LOG.slice(0, 3).join('\n') + '\n');
  assert.deepEqual(subagentsOf(file).map((s) => [s.description, s.state]), [['State pass', 'running']], 'a log written anew is read anew');
});

const limitEvent = (more = {}) => event({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', rateLimitType: 'five_hour', resetsAt: 1795000000, ...more } });
const result = (more = {}) => event({ type: 'result', subtype: 'success', is_error: false, result: 'Done.', ...more });
test('runLimit reads a rejected window as the stop, unless the run kept going on overage or ended well', () => {
  const now = Date.parse('2026-11-18T00:00:00Z');
  const reset = new Date(1795000000 * 1000).toISOString();
  assert.equal(runLimit(write('limit.log', [limitEvent()]), now), reset);
  assert.equal(runLimit(write('limit-error.log', [limitEvent(), result({ is_error: true, result: 'Claude AI usage limit reached' })]), now), reset);
  assert.equal(runLimit(write('overage.log', [limitEvent({ overageStatus: 'allowed', isUsingOverage: true, overageInUse: true })]), now), null);
  assert.equal(runLimit(write('overage-in-use.log', [limitEvent({ overageInUse: true })]), now), null);
  assert.equal(runLimit(write('overage-using.log', [limitEvent({ isUsingOverage: true })]), now), null);
  assert.equal(runLimit(write('overage-spent.log', [limitEvent({ overageStatus: 'rejected', overageInUse: true })]), now), reset, 'extra usage in use but spent refuses the run');
  assert.equal(runLimit(write('success.log', [limitEvent(), assistant('t1', [{ type: 'text', text: 'Handed back.' }]), result()]), now), null, 'a run that ended well after the event finished');
  assert.equal(runLimit(write('past.log', [limitEvent()]), Date.parse(reset)), null);
});
