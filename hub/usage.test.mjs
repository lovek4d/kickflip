import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readAudit } from '../shared/audit.mjs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { usageReader, saveRunUsage, checkUsagePause, contextReading, toneOf } from './usage.mjs';
import { readUsageGate } from '../shared/usage-gate.mjs';
import { runLimit } from '../shared/run-log.mjs';
import { saveClaudeUsage } from '../shared/usage-file.mjs';
import { tempDir } from '../shared/temp-dir.mjs';

const originalHome = process.env.HOME;
const home = tempDir('usage-');
process.env.HOME = home;
after(() => { process.env.HOME = originalHome; });
const NOW = Date.parse('2026-11-01T21:00:00Z');
const HOUR = 3600_000;
const iso = (time) => new Date(time).toISOString();
const write = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value)); };
function fixture(t) {
  const dir = fs.mkdtempSync(path.join(home, 'case-'));
  let time = NOW;
  const file = (...p) => path.join(dir, ...p);
  const claude = (over = {}) => write(file('.claude', 'kickflip', 'usage.json'), { claude: {
    at: iso(NOW), five_hour: { used_percentage: 42, resets_at: iso(NOW + HOUR) },
    seven_day: { used_percentage: 75, resets_at: iso(NOW + 24 * HOUR) }, ...over,
  }, codex: { five_hour: { used_percentage: 99 } } });
  const log = (name, { primary = 20, secondary = 30, reset = NOW + HOUR, mtime = NOW, text = '', payload = true } = {}) => {
    const limits = { rate_limits: { primary: { used_percent: primary, resets_at: reset / 1000, window_minutes: 300 }, secondary: { used_percent: secondary, resets_at: (NOW + 24 * HOUR) / 1000, window_minutes: 10080 } } };
    const target = file('.codex', 'sessions', '2026', '11', '01', `rollout-${name}.jsonl`);
    write(target, JSON.stringify(payload ? { payload: limits } : limits) + '\n' + text);
    fs.utimesSync(target, new Date(mtime), new Date(mtime));
    return target;
  };
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return { home: dir, file, claude, log, read: usageReader({ home: dir, now: () => time }), advance: (ms) => { time += ms; } };
}

test('missing files hide Claude; Codex with share on but without rollouts has no reading', (t) => {
  assert.deepEqual(usageReader({ now: () => NOW })(), { claude: null, codex: null });
  const f = fixture(t);
  assert.deepEqual(f.read({ codexShare: 'on' }), { claude: null, codex: { at: null, five_hour: null, seven_day: null } });
});

test('Claude comes from usage.json without run logs, with window reset times and reading time', (t) => {
  const f = fixture(t);
  f.claude();
  const r = f.read();
  assert.deepEqual(r.claude, { at: iso(NOW), five_hour: { used_percentage: 42, resets_at: iso(NOW + HOUR), state: 'live', tone: 'ok' }, seven_day: { used_percentage: 75, resets_at: iso(NOW + 24 * HOUR), state: 'live', tone: 'ok' } });
  assert.equal(r.codex, null);
  f.claude({ five_hour: { used_percentage: 50, resets_at: iso(NOW + HOUR) } });
  assert.equal(f.read().claude.five_hour.used_percentage, 50);
});

test('a reset window reads 0%, independently of the weekly window', (t) => {
  const f = fixture(t);
  f.claude({ five_hour: { used_percentage: 95, resets_at: iso(NOW) } });
  assert.deepEqual(f.read().claude.five_hour, { used_percentage: 0, resets_at: iso(NOW), state: 'reset', tone: 'ok' });
  assert.equal(f.read().claude.seven_day.state, 'live');
  f.claude({ seven_day: { used_percentage: 99, resets_at: iso(NOW - 1) } });
  assert.equal(f.read().claude.seven_day.used_percentage, 0);
});

test('a reading older than its window is stale, including when its recorded reset passed', (t) => {
  const f = fixture(t);
  f.claude({ at: iso(NOW - 6 * HOUR), five_hour: { used_percentage: 95, resets_at: iso(NOW - HOUR) } });
  assert.equal(f.read().claude.five_hour.state, 'stale');
  assert.equal(f.read().claude.five_hour.used_percentage, 95);
  assert.equal(f.read().claude.seven_day.state, 'live');
  f.claude({ at: iso(NOW - 8 * 24 * HOUR) });
  assert.equal(f.read().claude.seven_day.state, 'stale');
});

test('Codex requires share on, even when a cached reading exists', (t) => {
  const f = fixture(t);
  f.log('a');
  assert.equal(f.read().codex, null);
  assert.equal(f.read({ codexShare: 'on' }).codex.five_hour.used_percentage, 20);
  assert.equal(f.read({ codexShare: 'off' }).codex, null);
});

test('Codex takes the highest readings in the newest window, allowing three minutes of reset drift', (t) => {
  const f = fixture(t);
  f.log('old-window', { primary: 99, secondary: 100, reset: NOW - HOUR });
  f.log('high-primary', { primary: 42, secondary: 10, mtime: NOW - 1000 });
  f.log('high-week', { primary: 30, secondary: 57, reset: NOW + HOUR - 180_000 });
  f.log('outside-drift', { primary: 98, secondary: 99, reset: NOW + HOUR - 181_000 });
  const r = f.read({ codexShare: 'on' }).codex;
  assert.deepEqual(r, { at: iso(NOW), five_hour: { used_percentage: 42, resets_at: iso(NOW + HOUR), state: 'live', tone: 'ok' }, seven_day: { used_percentage: 57, resets_at: iso(NOW + 24 * HOUR), state: 'live', tone: 'ok' } });
});

test('Codex reads only the six newest rollouts by mtime, and the last limits in each', (t) => {
  const f = fixture(t);
  f.log('excluded', { primary: 99, reset: NOW + 2 * HOUR, mtime: NOW - 10_000 });
  for (let i = 0; i < 6; i++) f.log(`new-${i}`, { primary: 10 + i, mtime: NOW - i });
  const file = f.log('last', { primary: 100, mtime: NOW + 1 });
  fs.appendFileSync(file, JSON.stringify({ rate_limits: { primary: { used_percent: 22, resets_at: (NOW + HOUR) / 1000 } } }) + '\n{"rate_limits":\n');
  fs.utimesSync(file, new Date(NOW), new Date(NOW));
  const r = f.read({ codexShare: 'on' }).codex;
  assert.equal(r.five_hour.used_percentage, 22);
  assert.equal(r.seven_day.used_percentage, 30);
});

test('Codex scans cache briefly, while window reset state updates on every read', (t) => {
  const f = fixture(t);
  f.log('a', { reset: NOW + 30_000 });
  assert.equal(f.read({ codexShare: 'on' }).codex.five_hour.used_percentage, 20);
  f.log('a', { primary: 80, reset: NOW + HOUR });
  f.advance(30_000);
  assert.equal(f.read({ codexShare: 'on' }).codex.five_hour.state, 'reset');
  f.advance(30_000);
  assert.equal(f.read({ codexShare: 'on' }).codex.five_hour.used_percentage, 80);
});

test('malformed JSON, missing limits and partial rollout lines leave no reading', (t) => {
  const f = fixture(t);
  write(f.file('.claude', 'kickflip', 'usage.json'), '{');
  const file = f.log('invalid');
  write(file, '{"payload":{"rate_limits":{"primary":{"used_percent":42}}}}\n{"rate_limits":\n');
  assert.deepEqual(f.read({ codexShare: 'on' }), { claude: null, codex: { at: null, five_hour: null, seven_day: null } });
  f.claude({ at: 'bad', five_hour: { used_percentage: 'bad' }, seven_day: null });
  assert.deepEqual(f.read().claude, { at: null, five_hour: null, seven_day: null });
});

test('Codex can find limits beyond the short tail and ignores newer unrelated lines', (t) => {
  const f = fixture(t);
  f.log('long', { primary: 48, text: JSON.stringify({ message: 'x'.repeat(300 * 1024) }) + '\n' });
  assert.equal(f.read({ codexShare: 'on' }).codex.five_hour.used_percentage, 48);
});

test('Codex readings become stale per window after their rollout mtime', (t) => {
  const f = fixture(t);
  f.log('old', { mtime: NOW - 5 * HOUR - 1 });
  const r = f.read({ codexShare: 'on' }).codex;
  assert.equal(r.at, iso(NOW - 5 * HOUR - 1));
  assert.equal(r.five_hour.state, 'stale');
  assert.equal(r.seven_day.state, 'live');
});

// docs/adr/2026-11-06-1249-the-pause-line-reads-every-headless-agents-usage.md
const stamp = (time) => iso(time).replace(/[:.]/g, '-');
// Each event was written at its own at, the log's mtime by default; at null leaves its time out, as older logs do.
function runLog(f, role, start, { events = [], mtime = start, codex = false } = {}) {
  const target = f.file('.claude', 'kickflip', 'logs', `${role}-GH-1-${stamp(start)}.log`);
  const event = ({ five = 0.5, seven = 0.3, status = 'allowed', fiveStatus = 'allowed', reset = NOW + HOUR, type = 'five_hour', at = mtime, extra = {} }) => JSON.stringify({ type: 'rate_limit_event', ...(at && { written_at: iso(at) }), rate_limit_info: {
    status, ...extra, rateLimitType: type, resetsAt: (type === 'seven_day' ? NOW + 24 * HOUR : reset) / 1000,
    unifiedWindows: { five_hour: { utilization: five, resetsAt: reset / 1000, status: fiveStatus }, seven_day: { utilization: seven, resetsAt: (NOW + 24 * HOUR) / 1000, status: 'allowed' } },
  } });
  write(target, codex ? 'session id: abc\nworking\n' : [JSON.stringify({ type: 'system', subtype: 'init', session_id: 's' }), ...events.map(event), JSON.stringify({ type: 'assistant' })].join('\n') + '\n');
  fs.utimesSync(target, new Date(mtime), new Date(mtime));
  return target;
}

// docs/adr/2026-12-24-2140-the-hub-reads-usage-first-each-beat-and-everything-else-reads-that-figure.md
const MIN = 60_000;
// The hub's reading at time, then what every reader reads.
const beat = (f, time = NOW) => { saveRunUsage({ home: f.home, now: time }); return f.read().claude; };

test("the hub saves the last usage of the run log written last, and every reader takes it from usage.json", (t) => {
  const f = fixture(t);
  f.claude({ at: iso(NOW - 30 * MIN), five_hour: { used_percentage: 42, resets_at: iso(NOW + HOUR) } });
  runLog(f, 'builder', NOW - 20 * MIN, { events: [{ five: 0.6 }, { five: 0.81, seven: 0.52 }], mtime: NOW - MIN });
  runLog(f, 'planner', NOW - 10 * MIN, { events: [{ five: 0.87 }], mtime: NOW - 2 * MIN });
  write(f.file('.claude', 'kickflip', 'logs', 'hub-orchestrator.log'), JSON.stringify({ type: 'rate_limit_event', rate_limit_info: { unifiedWindows: { five_hour: { utilization: 1, resetsAt: (NOW + HOUR) / 1000 } } } }) + '\n');
  assert.equal(f.read().claude.five_hour.used_percentage, 42, 'a reader never opens a log');
  assert.deepEqual(beat(f), {
    at: iso(NOW - MIN),
    five_hour: { used_percentage: 81, resets_at: iso(NOW + HOUR), state: 'live', tone: 'high' },
    seven_day: { used_percentage: 52, resets_at: iso(NOW + 24 * HOUR), state: 'live', tone: 'ok' },
  });
  assert.deepEqual(JSON.parse(fs.readFileSync(f.file('.claude', 'kickflip', 'usage.json'), 'utf8')).codex, { five_hour: { used_percentage: 99 } }, 'the rest of the file is kept');
});

test('a log with no usage, or none in a window still open, falls to the next one', (t) => {
  const f = fixture(t);
  runLog(f, 'lander', NOW - MIN, { mtime: NOW });
  runLog(f, 'builder', NOW - 2 * MIN, { codex: true });
  runLog(f, 'planner', NOW - 5 * MIN, { events: [{ five: 0.7 }], mtime: NOW - 3 * MIN });
  assert.equal(beat(f).five_hour.used_percentage, 70);
  const g = fixture(t);
  runLog(g, 'builder', NOW - 2 * HOUR, { events: [{ five: 0.99 }] });
  saveRunUsage({ home: g.home, now: NOW + 25 * HOUR });
  assert.equal(g.read().claude, null);
});

test("a figure written after the saved one replaces it, up or down, and one written before a status line's only raises it", (t) => {
  const f = fixture(t);
  const log = (five, at) => runLog(f, 'builder', NOW - HOUR, { events: [{ five, at }], mtime: NOW });
  f.claude({ at: iso(NOW - 5 * MIN) });
  log(0.3, NOW - 6 * MIN);
  assert.equal(beat(f).five_hour.used_percentage, 42);
  log(0.3, NOW - 4 * MIN);
  assert.equal(beat(f).five_hour.used_percentage, 30);
  assert.equal(f.read().claude.at, iso(NOW - 4 * MIN));
  f.claude({ at: iso(NOW) });
  log(0.5, NOW - MIN);
  assert.equal(beat(f).five_hour.used_percentage, 50);
  assert.equal(f.read().claude.at, iso(NOW), 'and the time never goes back');
});

test("a run last told 89% doesn't lower another's later 90% by logging a tool's result, nor raise a later lower figure", (t) => {
  const f = fixture(t);
  const builder = (role, five, at, mtime) => runLog(f, role, NOW - HOUR, { events: [{ five, at }], mtime });
  builder('builder', 0.89, NOW - 3 * MIN, NOW - 3 * MIN);
  builder('planner', 0.9, NOW - 2 * MIN, NOW - 2 * MIN);
  assert.equal(beat(f).five_hour.used_percentage, 90);
  builder('builder', 0.89, NOW - 3 * MIN, NOW - MIN);
  assert.equal(beat(f).five_hour.used_percentage, 90);
  assert.equal(f.read().claude.at, iso(NOW - 2 * MIN));
  builder('planner', 0.1, NOW - 2 * MIN + 1, NOW - MIN + 1);
  assert.equal(beat(f).five_hour.used_percentage, 10);
  builder('builder', 0.89, NOW - 3 * MIN, NOW);
  assert.equal(beat(f).five_hour.used_percentage, 10);
});

test('a newer figure in an earlier window replaces, as after a change of Claude account', (t) => {
  const f = fixture(t);
  runLog(f, 'builder', NOW - HOUR, { events: [{ five: 0.95, reset: NOW + 4 * HOUR }], mtime: NOW - 2 * MIN });
  assert.equal(beat(f).five_hour.used_percentage, 95);
  runLog(f, 'planner', NOW - HOUR, { events: [{ five: 0.05 }], mtime: NOW - MIN });
  assert.deepEqual([beat(f).five_hour.used_percentage, f.read().claude.five_hour.resets_at], [5, iso(NOW + HOUR)]);
  runLog(f, 'builder', NOW - HOUR, { events: [{ five: 0.95, reset: NOW + 4 * HOUR, at: NOW - 2 * MIN }], mtime: NOW });
  assert.equal(beat(f).five_hour.used_percentage, 5, "the old account's log, written again, doesn't bring it back");
});

test('a figure whose event has no time never lowers, but raises and opens a later window', (t) => {
  const f = fixture(t);
  const log = (five, reset = NOW + HOUR) => runLog(f, 'builder', NOW - HOUR, { events: [{ five, reset, at: null }], mtime: NOW });
  f.claude({ at: iso(NOW - 5 * MIN) });
  log(0.3);
  assert.equal(beat(f).five_hour.used_percentage, 42);
  log(0.99, NOW + HOUR / 2);
  assert.equal(beat(f).five_hour.used_percentage, 42, 'an earlier window');
  log(0.43);
  assert.equal(beat(f).five_hour.used_percentage, 43);
  log(0.02, NOW + 5 * HOUR);
  assert.equal(beat(f).five_hour.used_percentage, 2);
});

test("after a window resets, the new window replaces the old whatever its figure, and a log's older one never comes back", (t) => {
  const f = fixture(t);
  f.claude({ five_hour: { used_percentage: 95, resets_at: iso(NOW - MIN) } });
  assert.equal(beat(f).five_hour.used_percentage, 0);
  runLog(f, 'builder', NOW - HOUR, { events: [{ five: 0.02, reset: NOW + 5 * HOUR }], mtime: NOW - 2 * MIN });
  assert.deepEqual([beat(f).five_hour.used_percentage, f.read().claude.five_hour.resets_at], [2, iso(NOW + 5 * HOUR)]);
  runLog(f, 'planner', NOW - HOUR, { events: [{ five: 0.96, reset: NOW - MIN, at: NOW - 3 * MIN }], mtime: NOW });
  assert.equal(beat(f).five_hour.used_percentage, 2);
});

test('a reading that fails throws and keeps the saved figure', (t) => {
  const f = fixture(t);
  f.claude();
  write(f.file('.claude', 'kickflip', 'logs'), 'not a folder');
  assert.throws(() => saveRunUsage({ home: f.home, now: NOW }), { code: 'ENOTDIR' });
  assert.equal(f.read().claude.five_hour.used_percentage, 42);
});

test('reading the gate opens no run log and lists no folder of them', (t) => {
  const f = fixture(t);
  f.claude({ five_hour: { used_percentage: 91, resets_at: iso(NOW + HOUR) } });
  const logs = path.dirname(runLog(f, 'builder', NOW, { events: [{ five: 0.5 }] }));
  const touched = [];
  for (const name of /** @type {const} */ (['readdirSync', 'statSync', 'openSync', 'readFileSync'])) {
    const real = fs[name];
    t.mock.method(fs, name, (...args) => { touched.push(String(args[0])); return Reflect.apply(real, fs, args); });
  }
  assert.equal(readUsageGate({ home: f.home, now: NOW }).state, 'paused');
  assert.ok(touched.some((file) => file.endsWith('usage.json')));
  assert.deepEqual(touched.filter((file) => file.startsWith(logs)), []);
});

test('a run the limit rejected reads 100% for that window, and the run logs alone make a reading', (t) => {
  const f = fixture(t);
  runLog(f, 'builder', NOW - 20 * 60_000, { events: [{ five: 0.97 }, { five: 0.98, status: 'rejected', fiveStatus: 'rejected' }] });
  const r = beat(f);
  assert.equal(r.five_hour.used_percentage, 100);
  assert.equal(r.seven_day.used_percentage, 30);
  assert.equal(r.at, iso(NOW - 20 * 60_000));
});

// [The usage limit pauses the orchestrator, and the buffer pauses only the agents](../docs/adr/2026-12-25-1145-the-usage-limit-pauses-the-orchestrator-and-the-buffer-only-the-agents.md)
const FULL = { five: 1, status: 'rejected', fiveStatus: 'rejected' };
const ON = { overageStatus: 'allowed', overageInUse: true, isUsingOverage: true };
const OFF = { overageStatus: 'rejected', overageDisabledReason: 'org_level_disabled', isUsingOverage: false };
const limitOf = (f, time = NOW) => readUsageGate({ home: f.home, now: time }).limit_resets_at;

test('the gate reads the limit from what the last run said of extra usage in the window', (t) => {
  const f = fixture(t);
  const run = (role, event, at) => { runLog(f, role, NOW - HOUR, { events: [{ ...event, at }], mtime: at }); return beat(f); };
  assert.equal(run('builder', { ...FULL, extra: OFF }, NOW - 9 * MIN).five_hour.extra_usage.on, false);
  assert.equal(limitOf(f), iso(NOW + HOUR), 'refused');
  assert.equal(run('planner', { ...FULL, extra: ON }, NOW - 8 * MIN).seven_day.extra_usage.on, false, 'extra usage in one window says nothing of the other');
  assert.equal(limitOf(f), null, 'a later run went on');
  assert.equal(run('lander', { ...FULL, extra: { ...ON, overageStatus: 'rejected' } }, NOW - 7 * MIN).five_hour.extra_usage.on, false);
  assert.equal(limitOf(f), iso(NOW + HOUR), 'the extra usage is spent');
});

test("a status line's 100% keeps a run's word on extra usage, and a word older than its figure still counts", (t) => {
  const f = fixture(t);
  const line = ({ home }, at) => saveClaudeUsage({ five_hour: { used_percentage: 100, resets_at: iso(NOW + HOUR) }, seven_day: null, at: iso(at) }, { home });
  runLog(f, 'builder', NOW - HOUR, { events: [{ five: 0.97, extra: OFF }], mtime: NOW - 9 * MIN });
  beat(f);
  line(f, NOW - 8 * MIN);
  write(f.file('.claude', 'kickflip', 'settings.json'), { keepGoing: { window: 'five_hour', until: iso(NOW + HOUR) } });
  assert.equal(limitOf(f), iso(NOW + HOUR), 'extra usage is off, so Keep going lets nothing run');
  const g = fixture(t);
  line(g, NOW);
  assert.equal(limitOf(g), iso(NOW + HOUR));
  runLog(g, 'builder', NOW - HOUR, { events: [{ ...FULL, extra: ON }], mtime: NOW - MIN });
  assert.equal(beat(g).at, iso(NOW), "the reading's time never goes back");
  assert.equal(limitOf(g), null);
});

test("a window's word on extra usage ends with it", (t) => {
  const f = fixture(t);
  runLog(f, 'builder', NOW - HOUR, { events: [{ ...FULL, extra: ON }], mtime: NOW - MIN });
  beat(f);
  const next = NOW + 6 * HOUR;
  saveClaudeUsage({ five_hour: { used_percentage: 100, resets_at: iso(next) }, seven_day: null, at: iso(NOW + 2 * HOUR) }, { home: f.home });
  assert.equal(limitOf(f, NOW + 2 * HOUR), iso(next));
});

test("runLimit gives the reset of a run whose last usage event the limit rejected, while that reset is ahead", (t) => {
  const f = fixture(t);
  const limited = runLog(f, 'builder', NOW - HOUR, { events: [{ five: 0.9 }, { five: 1, status: 'rejected', fiveStatus: 'rejected' }] });
  assert.equal(runLimit(limited, NOW), iso(NOW + HOUR));
  assert.equal(runLimit(limited, NOW + HOUR), null);
  const weekly = runLog(f, 'lander', NOW - HOUR, { events: [{ five: 0.4, seven: 1, status: 'rejected', type: 'seven_day' }] });
  assert.equal(runLimit(weekly, NOW), iso(NOW + 24 * HOUR));
  assert.equal(runLimit(runLog(f, 'planner', NOW - HOUR, { events: [{ five: 0.98, status: 'rejected', fiveStatus: 'rejected' }, { five: 0.1, reset: NOW + 5 * HOUR }] }), NOW), null);
  assert.equal(runLimit(f.file('missing.log'), NOW), null);
});

test('the hub remembers the gate across ticks and restarts, wakes after paused and never after going', async (t) => {
  const f = fixture(t);
  const woke = [];
  const check = (state, window = null) => checkUsagePause({ home: f.home, gate: { state, window }, resume: async (window) => woke.push(window) });
  await check('normal');
  await check('paused', 'five_hour');
  assert.deepEqual(woke, []);
  assert.deepEqual(JSON.parse(fs.readFileSync(f.file('.claude', 'kickflip', 'usage-gate-state.json'), 'utf8')), { state: 'paused', window: 'five_hour' });
  await check('normal');
  assert.deepEqual(woke, ['five_hour']);
  await check('normal');
  assert.deepEqual(woke, ['five_hour']);
  await check('paused', 'seven_day');
  await check('going', 'seven_day');
  await check('normal');
  assert.deepEqual(woke, ['five_hour']);
  await check('paused', 'seven_day');
  await check('normal');
  assert.deepEqual(woke, ['five_hour', 'seven_day']);
});

// docs/adr/2026-11-05-0913-the-hub-and-each-board-keep-an-audit-log-of-the-calls-their-code-makes.md
test("each pause that starts, and each that lifts and wakes the boards, goes in the hub's audit log, which kickflip audit prints", async (t) => {
  const f = fixture(t);
  const cli = () => spawnSync(process.execPath, [fileURLToPath(new URL('../bin/kickflip.mjs', import.meta.url)), 'audit'], { env: { ...process.env, HOME: f.home }, encoding: 'utf8' });
  assert.deepEqual([cli().status, cli().stdout], [0, 'No calls in the last 30 days.\n']);
  const check = (state, window = null) => checkUsagePause({ home: f.home, gate: { state, window, pause_at: 90, used: window && 91 }, resume: async () => {} });
  await check('normal');
  await check('paused', 'five_hour');
  await check('paused', 'five_hour');
  await check('going', 'five_hour');
  await check('normal');
  await check('paused', 'seven_day');
  await check('normal');
  const log = readAudit(f.file('.claude', 'kickflip', 'audit.jsonl'));
  assert.deepEqual(log.map((e) => [e.call, e.result, e.reason]), [
    ['usage-pause', 'paused', "Claude's 5-hour usage reached the 90% line."],
    ['usage-pause', 'paused', "Claude's weekly usage reached the 90% line."],
    ['usage-resume', 'resumed', "Claude's weekly usage is under the line again, so every board was told."],
  ]);
  assert.deepEqual(log[0].inputs, { gate: { state: 'paused', window: 'five_hour', pause_at: 90, used: 91 }, previous: 'normal' });
  const printed = cli();
  assert.equal(printed.status, 0, printed.stderr);
  assert.match(printed.stdout, /^\S+ usage-pause: paused\. Claude's 5-hour usage reached the 90% line\.\n {2}inputs: \{"gate":/);
  assert.equal(printed.stdout.trim().split('\n').length, 6);
});

// docs/adr/2026-11-05-1849-pause-board-and-pause-hub-pause-new-work-by-hand.md
test('Pause hub starts and lifts as the usage pause does, waking every board, and the audit log says the owner paused it', async (t) => {
  const f = fixture(t);
  const woke = [];
  const check = (state, manual = null) => checkUsagePause({ home: f.home, gate: { state, manual, window: null, pause_at: 90, used: null, resets_at: '2026-11-06T12:00:00.000Z' }, resume: async (window) => woke.push(window) });
  await check('paused', 'hub');
  await check('normal');
  const log = readAudit(f.file('.claude', 'kickflip', 'audit.jsonl'));
  assert.deepEqual(log.map((e) => [e.call, e.result, e.reason]), [
    ['usage-pause', 'paused', 'The owner paused the hub until 2026-11-06T12:00:00.000Z.'],
    ['usage-resume', 'resumed', "The owner's pause of the hub ended, so every board was told."],
  ]);
  assert.deepEqual(woke, ['manual']);
});

test('a session\'s context reading is its saved percents and time, null without one', () => {
  const dir = tempDir('context-');
  try {
    fs.mkdirSync(path.join(dir, '.claude', 'kickflip', 'context'), { recursive: true });
    fs.writeFileSync(path.join(dir, '.claude', 'kickflip', 'context', 's-1.json'), JSON.stringify({ percent: 62, at: '2026-11-03T10:00:00.000Z' }));
    fs.writeFileSync(path.join(dir, '.claude', 'kickflip', 'context', 'bad.json'), '{nope');
    fs.writeFileSync(path.join(dir, '.claude', 'kickflip', 'context', 's-2.json'), JSON.stringify({ window: 18, percent: 62, at: '2026-11-03T10:00:00.000Z' }));
    assert.deepEqual(contextReading('s-1', { home: dir }), { percent: 62, at: '2026-11-03T10:00:00.000Z' });
    assert.deepEqual(contextReading('s-2', { home: dir }), { window: 18, percent: 62, at: '2026-11-03T10:00:00.000Z' });
    assert.equal(contextReading('bad', { home: dir }), null);
    assert.equal(contextReading('missing', { home: dir }), null);
    assert.equal(contextReading('../x', { home: dir }), null);
    assert.equal(contextReading(undefined, { home: dir }), null);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// [A usage bar turns orange by twice the buffer left or 10% left, and red at the buffer](../docs/adr/2026-12-30-2213-a-usage-bar-turns-orange-by-twice-the-buffer-or-10-percent-left.md)
test('a window carries the tone its bar draws: high from twice the buffer or 10% left, whichever comes first, full at the pause line, stale grey, a reset window ok', () => {
  const tones = (line, ...used) => used.map((n) => toneOf('live', n, line));
  assert.deepEqual(tones(undefined, 79, 80, 89, 90), ['ok', 'high', 'high', 'full'], 'the default line is 90');
  assert.deepEqual(tones(100, 89, 90, 99, 100), ['ok', 'high', 'high', 'full'], 'with no buffer, 10% left');
  assert.deepEqual(tones(99, 89, 90, 98, 99), ['ok', 'high', 'high', 'full']);
  assert.deepEqual(tones(95, 89, 90, 94, 95), ['ok', 'high', 'high', 'full']);
  assert.deepEqual(tones(93, 85, 86, 92, 93), ['ok', 'high', 'high', 'full'], 'a typed buffer of 7%');
  assert.deepEqual(tones(80, 59, 60, 79, 80), ['ok', 'high', 'high', 'full']);
  // Twice the buffer is under zero here, so orange starts halfway to the line.
  assert.deepEqual(tones(40, 19, 20, 39, 40), ['ok', 'high', 'high', 'full']);
  assert.deepEqual(tones(1, 0, 1), ['ok', 'full']);
  for (const line of [90, 100]) assert.equal(toneOf('stale', 95, line), 'stale');
  assert.equal(toneOf('reset', 0, 100), 'ok');
});

test('both products’ 5-hour and week windows take the one tone', (t) => {
  const f = fixture(t);
  const window = (used_percentage) => ({ used_percentage, resets_at: iso(NOW + HOUR) });
  const tonesAt = (used, pauseAt) => {
    f.claude({ five_hour: window(used), seven_day: window(used) });
    f.log('a', { primary: used, secondary: used });
    // A second past the reader's cache of Codex's scan.
    f.advance(61_000);
    const { claude, codex } = f.read({ codexShare: 'on', pauseAt });
    return [claude.five_hour, claude.seven_day, codex.five_hour, codex.seven_day].map((w) => w.tone);
  };
  assert.deepEqual(tonesAt(89, 100), ['ok', 'ok', 'ok', 'ok']);
  assert.deepEqual(tonesAt(90, 100), ['high', 'high', 'high', 'high']);
  assert.deepEqual(tonesAt(100, 100), ['full', 'full', 'full', 'full']);
  for (const [used, line, tone] of [[90, 99, 'high'], [99, 99, 'full'], [90, 95, 'high'], [60, 80, 'high'], [80, 80, 'full'], [93, 93, 'full']]) {
    assert.deepEqual(tonesAt(used, line), [tone, tone, tone, tone], `${used}% under a ${line} line`);
  }
});

test('the reader tones each window by the pause line it is given', (t) => {
  const f = fixture(t);
  f.claude({ five_hour: { used_percentage: 82, resets_at: iso(NOW + HOUR) } });
  assert.equal(f.read().claude.five_hour.tone, 'high');
  assert.equal(f.read({ pauseAt: 80 }).claude.five_hour.tone, 'full');
  assert.equal(f.read({ pauseAt: 95 }).claude.five_hour.tone, 'ok');
  assert.equal(f.read({ pauseAt: 100 }).claude.five_hour.tone, 'ok');
});
