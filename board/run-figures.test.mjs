// [Every agent run keeps its figures for good](../docs/adr/2026-12-18-2030-every-agent-run-keeps-its-figures-for-good.md):
// each ended run's cost, tokens, time and ending, on its record, from its launch to the fill-in of runs before it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { at, board, home, onHome, read, site, write } from './board-fixture.mjs';
import { runMigrations } from './migrations.mjs';
import { fillInRuns, settleRuns, trackRun } from './run-figures.mjs';
import * as store from './store.mjs';

const LOG1 = 'builder-A1-2026-12-18T10-00-00-000Z.log';
const LOG2 = 'builder-A1-2026-12-18T12-00-00-000Z.log';
const LAUNCHED = '2026-12-18T10:00:01.000Z';
const ENDED = '2026-12-18T11:00:00.000Z';
const recordOf = (name = 'A1') => site('audit', 'data', 'agents', `${name}.json`);
const openRuns = () => read(site('audit', 'data', 'open-runs.json'));
const init = (cwd = '/elsewhere') => ({ type: 'system', subtype: 'init', cwd });
const result = (costUSD, extra = {}) => ({ type: 'result', is_error: false, duration_ms: 60_000, total_cost_usd: 999,
  model_usage_since_last_result: { 'claude-opus-5-5': { inputTokens: 1, outputTokens: 2, cacheReadInputTokens: 3, cacheCreationInputTokens: 4, costUSD } }, ...extra });
function writeLog(name, ...events) {
  const file = at('kickflip', 'logs', name);
  write(file, events.map((e) => (typeof e === 'string' ? e : JSON.stringify(e)) + '\n').join(''));
  fs.utimesSync(file, new Date(ENDED), new Date(ENDED));
}
const record = (extra = {}) => ({ label: 'Builder', kind: 'claude', model: 'opus', started: LAUNCHED, session: { id: 's1', pid: 41, log: LOG1, at: LAUNCHED }, ...extra });
// Whose process runs: those of pids, started as their session was recorded.
const running = (...pids) => () => new Map(pids.map((pid) => [pid, Date.parse(LAUNCHED)]));
const audit = () => site('audit');

// The figures of one run on a record, settled once its process is gone.
async function settled(events, extra = {}) {
  writeLog(LOG1, ...events);
  write(recordOf(), record());
  await trackRun(audit(), recordOf(), read(recordOf()));
  write(recordOf(), record(extra));
  await settleRuns(audit(), { starts: running(), home });
  return read(recordOf()).runs;
}

test('a run keeps its figures once its process is gone, its cost the sum of what each result used', async () => {
  writeLog(LOG1, init(), result(1.5), result(0.25));
  write(recordOf(), record());
  await trackRun(audit(), recordOf(), read(recordOf()));
  await settleRuns(audit(), { starts: running(41), home });
  assert.equal(read(recordOf()).runs, undefined, 'a run still going has none');
  // No answer from ps is no sign the run is over.
  await settleRuns(audit(), { starts: () => null, home });
  assert.deepEqual(Object.keys(openRuns()), [LOG1]);
  await settleRuns(audit(), { starts: running(), home });
  assert.deepEqual(read(recordOf()).runs, [{ log: LOG1, role: 'builder', kind: 'claude', model: 'opus', started: '2026-12-18T10:00:00.000Z', ended: ENDED,
    ms: 120_000, cost: 1.75, tokens: { input: 2, output: 4, cache_read: 6, cache_write: 8 }, end: 'finished' }]);
  assert.deepEqual(openRuns(), {});
});

// [A run's temp folder and a task's worktree go where they end](../docs/adr/2026-12-31-0240-a-runs-temp-folder-and-a-tasks-worktree-go-where-they-end.md)
test("a gone run's temp folder goes as it is settled, and one still going, or whose pid another process has, keeps its own", async () => {
  const gone = 2 ** 22 + 1;
  const dirOf = (pid) => at('kickflip', 'tmp', `run-${pid}-abcdef`);
  const track = (pid, log) => trackRun(audit(), recordOf(), record({ session: { id: 's', pid, log, at: LAUNCHED } }));
  for (const pid of [gone, gone + 1, process.pid]) write(path.join(dirOf(pid), 'scratch.txt'), 'x');
  await track(gone, LOG1);
  await track(gone + 1, LOG2);
  await track(process.pid, 'builder-A1-2026-12-18T14-00-00-000Z.log');
  const settledRuns = await settleRuns(audit(), { starts: running(gone + 1), home });
  assert.deepEqual(settledRuns.map((run) => [run.pid, run.file]), [[gone, recordOf()], [process.pid, recordOf()]]);
  assert.deepEqual([gone, gone + 1, process.pid].map((pid) => fs.existsSync(dirOf(pid))), [false, true, true]);
});

// [Agents have a model setting, and every run a thinking level](../docs/adr/2026-12-26-0420-agents-have-a-model-setting-and-every-run-a-thinking-level.md)
test('a run keeps the thinking level it ran at beside its model', async () => {
  writeLog(LOG1, init(), result(1));
  write(recordOf(), record({ effort: 'high' }));
  await trackRun(audit(), recordOf(), read(recordOf()));
  await settleRuns(audit(), { starts: running(), home });
  assert.deepEqual(read(recordOf()).runs.map((r) => [r.model, r.effort]), [['opus', 'high']]);
});

test('how a run ended: failed with its error, crashed when its process went with the record open, stopped when the board or orchestrator stopped it', async () => {
  const endOf = async (...args) => { const [run] = await settled(...args); fs.rmSync(recordOf()); return [run.end, run.why, run.cost]; };
  assert.deepEqual(await endOf([init(), result(1, { is_error: true, result: 'API Error: 500\nmore' })]), ['failed', 'API Error: 500', 1]);
  const [end, why, cost] = await endOf([init()]);
  assert.deepEqual([end, cost], ['crashed', null], 'a log with no result has an unknown cost, never zero');
  assert.ok(why);
  assert.deepEqual(await endOf([init()], { stopped: { run: 'build', at: '2026-12-18T10:30:00.000Z' } }), ['stopped', undefined, null]);
  assert.deepEqual(await endOf([init()], { done: '2026-12-18T10:30:00.000Z' }), ['stopped', undefined, null]);
  assert.deepEqual((await endOf([init()], { done: '2026-12-18T10:30:00.000Z', exited: true })).slice(0, 1), ['crashed']);
  assert.deepEqual(await endOf([init(), result(1)], { done: '2026-12-18T10:30:00.000Z', hold_stopped: true }), ['stopped', undefined, 1]);
  assert.deepEqual(await endOf(['OpenAI Codex v0.50.0'], { kind: 'codex', model: undefined, done: '2026-12-18T10:30:00.000Z' }), ['finished', undefined, null]);
});

test('a resume and a fresh start over the record each keep the runs before them, every run once', async (t) => {
  onHome(t);
  writeLog(LOG1, init(), result(1));
  writeLog(LOG2, init(), result(2));
  assert.equal((await board('builder', 'start', 'audit/A1', '--site', 'audit', '--label', 'Builder')).code, 0);
  // No process runs at these pids: the runs are over.
  const gone = 2 ** 22 + 1;
  await store.recordSession(audit(), 'audit/A1', null, gone, 'main', LOG1);
  await store.recordSession(audit(), 'audit/A1', null, gone + 1, 'main', LOG2);
  assert.deepEqual([read(recordOf()).runs.map((r) => r.log), read(recordOf()).session.log, Object.keys(openRuns())], [[LOG1], LOG2, [LOG2]]);
  assert.equal((await board('builder', 'start', 'audit/A1', '--site', 'audit', '--label', 'Builder')).code, 0);
  assert.deepEqual(read(recordOf()).runs.map((r) => [r.log, r.cost]), [[LOG1, 1], [LOG2, 2]]);
  await settleRuns(audit());
  assert.equal(read(recordOf()).runs.length, 2);
});

test('the first start fills in the runs whose logs are still there, and a second adds nothing', async (t) => {
  onHome(t);
  const tree = at('kickflip', 'worktrees', 'audit', 'A1');
  const planner = 'planner-A1-2026-12-18T09-00-00-000Z.log';
  // The record names its last run; the resume before it left only its log, known by the worktree it ran in.
  write(recordOf(), record({ worktree: { path: tree }, session: { id: 's2', pid: 2 ** 22 + 1, log: LOG2, at: '2026-12-18T12:00:01.000Z' }, done: '2026-12-18T12:30:00.000Z' }));
  write(recordOf('A1@grill'), { label: 'Grill', kind: 'grill', model: 'opus', started: LAUNCHED, done: ENDED, session: { pid: 2 ** 22 + 2, log: planner, at: '2026-12-18T09:00:01.000Z' } });
  writeLog(LOG1, init(tree), result(1));
  writeLog(LOG2, init(tree), result(2));
  writeLog(planner, init('/repo'), result(0.5));
  writeLog('builder-Z9-2026-12-18T08-00-00-000Z.log', init('/another/board/Z9'), result(7));
  writeLog('lander-audit__A1-2026-12-18T13-00-00-000Z.log', init(tree), 'landed');
  const said = [];
  assert.ok((await runMigrations('board', { site: audit(), log: (l) => said.push(l), error: (...e) => assert.fail(e.join(' ')) })).includes('run-figures'));
  assert.ok(said.includes('kept the figures of 3 runs'), said.join('\n'));
  const kept = () => [read(recordOf()).runs.map((r) => [r.log, r.role, r.cost]), read(recordOf('A1@grill')).runs.map((r) => [r.log, r.role, r.cost])];
  const once = [[[LOG1, 'builder', 1], [LOG2, 'builder', 2]], [[planner, 'grill', 0.5]]];
  assert.deepEqual(kept(), once);
  assert.deepEqual(await fillInRuns(audit()), []);
  assert.deepEqual(kept(), once);
});

test('the fill-in leaves a run still going to be kept as it ends', async () => {
  writeLog(LOG1, init());
  write(recordOf(), record());
  assert.deepEqual(await fillInRuns(audit(), { starts: running(41), home }), []);
  assert.deepEqual([read(recordOf()).runs, openRuns()[LOG1].pid], [undefined, 41]);
  writeLog(LOG1, init(), result(3));
  await settleRuns(audit(), { starts: running(), home });
  assert.deepEqual(read(recordOf()).runs.map((r) => r.cost), [3]);
});

test("a run whose log went before its figures were read is kept with what it cost unknown", async () => {
  write(recordOf(), record());
  await trackRun(audit(), recordOf(), read(recordOf()));
  await settleRuns(audit(), { starts: running(), home });
  const [run] = read(recordOf()).runs;
  assert.deepEqual([run.cost, run.tokens, run.ms, run.end], [null, null, null, 'crashed']);
  assert.equal(path.basename(run.log), LOG1);
});
