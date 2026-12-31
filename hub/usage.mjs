import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { audit, hubAudit } from '../shared/audit.mjs';
import { FOREVER } from './duration.mjs';
import { isoOf, lastMatch, lastRateLimit, launchedAt, logsDir, onExtraUsage } from '../shared/run-log.mjs';
import { saveClaudeUsage, usageFile } from '../shared/usage-file.mjs';

const CODEX_FILES = 6;
const CLAUDE_LOGS = 12;
const SAME_WINDOW_S = 180;
const WINDOW_MS = { five_hour: 5 * 3600_000, seven_day: 7 * 86400_000 };
const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
const num = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const win = (pct, resets) => ({ used_percentage: num(pct), resets_at: isoOf(resets) });

const lastRateLimits = (file) => lastMatch(file, 'rate_limits', (o) => {
  const rl = o?.payload?.rate_limits ?? o?.rate_limits;
  return rl?.primary ? { rl } : null;
});

// docs/adr/2026-11-06-1249-the-pause-line-reads-every-headless-agents-usage.md
// A headless Claude run's newest rate_limit_event (shared/run-log.mjs lastRateLimit) as its windows. A rejected window
// reads 100%. Each window carries what the event, written at `at`, says of extra usage in it, extra_usage {on, at}: on
// while Claude goes on past that window's 100% on it (run-log.mjs onExtraUsage), off when the event refuses extra usage
// or the run, and left out when it says neither.
function eventWindows(info, at) {
  const goesOn = onExtraUsage(info);
  const refused = !goesOn && (info.status === 'rejected' || info.overageStatus === 'rejected');
  const window = (key) => {
    const w = info.unifiedWindows?.[key];
    if (!w || num(w.utilization) == null) return null;
    const rejected = w.status === 'rejected' || (info.status === 'rejected' && info.rateLimitType === key);
    const read = win(rejected ? 100 : Math.round(num(w.utilization) * 1000) / 10, w.resetsAt);
    return refused || (goesOn && read.used_percentage >= 100) ? { ...read, extra_usage: { on: goesOn, at } } : read;
  };
  return { five_hour: window('five_hour'), seven_day: window('seven_day') };
}

// The logs in dir named with a launch time (shared/run-log.mjs launchedAt), {file, mtime}: the CLAUDE_LOGS written last,
// newest first. No folder has no logs.
function newestLogs(dir) {
  let names;
  try { names = fs.readdirSync(dir); } catch (e) { if (e.code === 'ENOENT') return []; throw e; }
  const files = [];
  for (const name of names) {
    if (Number.isNaN(launchedAt(name))) continue;
    const file = path.join(dir, name);
    const stat = fs.statSync(file, { throwIfNoEntry: false });
    if (stat) files.push({ file, mtime: stat.mtimeMs });
  }
  return files.sort((a, b) => b.mtime - a.mtime).slice(0, CLAUDE_LOGS);
}

// docs/adr/2026-12-24-2140-the-hub-reads-usage-first-each-beat-and-everything-else-reads-that-figure.md
// The first thing each beat of the hub's clock does, and nothing else does: saves the run logs' usage in usage.json
// (shared/usage-file.mjs), which every reader takes. The figure is the last in the log written last, passing over a log
// with none in a window still open. It is dated by its own event, never by its log, which a tool's result moves too; one
// whose event has no time is undated, at its log's last write.
export function saveRunUsage({ home = os.homedir(), now = Date.now() } = {}) {
  const open = (w) => w && (!w.resets_at || Date.parse(w.resets_at) > now);
  for (const { file, mtime } of newestLogs(logsDir(home))) {
    const event = lastRateLimit(file);
    if (!event) continue;
    const written = isoOf(event.written_at);
    const at = written ?? new Date(mtime).toISOString();
    const windows = eventWindows(event.rate_limit_info, at);
    if (!(open(windows.five_hour) || open(windows.seven_day))) continue;
    saveClaudeUsage({ ...windows, at, dated: Boolean(written) }, { home });
    return;
  }
}

function newestRollouts(sessions) {
  const files = [];
  const kids = (d) => { try { return fs.readdirSync(d).sort().reverse(); } catch { return []; } };
  outer: for (const y of kids(sessions)) for (const m of kids(path.join(sessions, y))) for (const d of kids(path.join(sessions, y, m))) {
    const dir = path.join(sessions, y, m, d);
    for (const f of kids(dir)) {
      if (!/^rollout-.*\.jsonl$/.test(f)) continue;
      try { files.push({ file: path.join(dir, f), mtime: fs.statSync(path.join(dir, f)).mtimeMs }); } catch {}
    }
    if (files.length >= CODEX_FILES * 2) break outer;
  }
  return files.sort((a, b) => b.mtime - a.mtime).slice(0, CODEX_FILES);
}

// Parallel sessions report the same window a few points apart: keep the highest reading for the newest window.
function scanCodex(sessions) {
  const readings = [];
  for (const { file, mtime } of newestRollouts(sessions)) {
    const r = lastRateLimits(file);
    if (r) readings.push({ ...r, mtime, resets: num(r.rl.primary.resets_at) });
  }
  if (!readings.length) return null;
  const current = Math.max(...readings.map((r) => r.resets ?? -Infinity));
  const same = readings.filter((r) => r.resets != null && Math.abs(r.resets - current) <= SAME_WINDOW_S);
  const pick = (key) => same.reduce((best, r) => (num(r.rl[key]?.used_percent) ?? -1) > (num(best?.rl[key]?.used_percent) ?? -1) ? r : best, null);
  if (!same.length) return null;
  const p = pick('primary');
  const s = pick('secondary');
  const newest = same.reduce((a, b) => (b.mtime > a.mtime ? b : a));
  const w = (r, key) => (r ? win(r.rl[key].used_percent, r.rl[key].resets_at) : null);
  return { five_hour: w(p, 'primary'), seven_day: w(s, 'secondary'), at: new Date(newest.mtime).toISOString() };
}

// The pause line while settings.json's pauseAt is unset or invalid (usage-gate.mjs usageGate).
export const DEFAULT_PAUSE_AT = 90;
// The near band under the pause line starts twice the buffer below 100, at 80% for the 90% line, and no sooner than
// halfway to the line, at 20% for the 40% one. Off (100) has none (usage-gate.mjs nearOf).
export const nearFrom = (line) => Math.max(2 * line - 100, Math.ceil(line / 2));
// [A usage bar turns orange by twice the buffer left or 10% left, and red at the buffer](../docs/adr/2026-12-30-2213-a-usage-bar-turns-orange-by-twice-the-buffer-or-10-percent-left.md)
// The colour every usage bar draws: stale readings grey, else high from the near band's start or 90% used, whichever
// comes first, and full at the pause line, which is 100% with the line Off.
export const toneOf = (state, used, line = DEFAULT_PAUSE_AT) => (state === 'stale' ? 'stale'
  : used >= line ? 'full' : used >= Math.min(nearFrom(line), 90) ? 'high' : 'ok');

function readingOf(reading, now, line) {
  if (!reading || typeof reading !== 'object' || Array.isArray(reading)) return null;
  const at = isoOf(reading.at);
  const window = (key) => {
    const raw = reading[key];
    if (!raw) return null;
    const w = win(raw.used_percentage, raw.resets_at);
    if (w.used_percentage == null) return null;
    const state = !at || now - Date.parse(at) > WINDOW_MS[key] ? 'stale'
      : w.resets_at && now >= Date.parse(w.resets_at) ? 'reset' : 'live';
    const used_percentage = state === 'reset' ? 0 : w.used_percentage;
    return { ...w, used_percentage, state, tone: toneOf(state, used_percentage, line), ...(raw.extra_usage && { extra_usage: raw.extra_usage }) };
  };
  return { at, five_hour: window('five_hour'), seven_day: window('seven_day') };
}

// codexShare: the setting in effect (push.mjs readCodexShare), which is Off while Codex isn't usable. pauseAt: the pause
// line each window's tone follows (toneOf).
// Claude's reading is usage.json's alone, whatever wrote it (shared/usage-file.mjs); Codex's scan is kept for cacheMs. A window that has reset reads 0%, and one read longer ago than its own length reads stale.
export function usageReader({ home = os.homedir(), now = Date.now, cacheMs = 60_000 } = {}) {
  const sessions = path.join(home, '.codex', 'sessions');
  let cached = null;
  let checked = -Infinity;
  return ({ codexShare = 'off', pauseAt = DEFAULT_PAUSE_AT } = {}) => {
    const time = now();
    const claude = readingOf(readJson(usageFile(home))?.claude, time, pauseAt);
    if (codexShare === 'off') return { claude, codex: null };
    if (time - checked >= cacheMs) {
      cached = scanCodex(sessions);
      checked = time;
    }
    return { claude, codex: readingOf(cached || { at: null }, time, pauseAt) };
  };
}

// A board session at or over this percent of its auto-compact window that isn't listening has filled its context: its turns fail until it
// compacts; Claude's own auto compact normally prevents it (docs/adr/2026-12-09-1300-claudes-auto-compact-replaces-the-hubs-typed-compact.md), so this reads red for a stuck one. listen is boards.mjs listenState, reading
// contextReading's.
const CONTEXT_FULL = 95;
export const contextFull = (listen, reading) => listen === 'deaf' && reading?.percent >= CONTEXT_FULL;

// The context percents bin/statusline.mjs last saved for a session, {window, percent, at}, or null: percent is of the
// auto-compact window, window of the model's whole window, absent when the session reported no token counts.
export function contextReading(session, { home = os.homedir() } = {}) {
  if (typeof session !== 'string' || !/^[\w-]+$/.test(session)) return null;
  const saved = readJson(path.join(home, '.claude', 'kickflip', 'context', `${session}.json`));
  if (num(saved?.percent) == null || !saved.at) return null;
  const window = num(saved.window);
  return { ...(window != null && { window }), percent: num(saved.percent), at: saved.at };
}

// docs/adr/2026-11-05-0913-the-hub-and-each-board-keep-an-audit-log-of-the-calls-their-code-makes.md: a pause that
// starts, and one that lifts and wakes the boards, go in the hub's audit log with the gate they read.
export async function checkUsagePause({ gate, home = os.homedir(), resume }) {
  const file = path.join(home, '.claude', 'kickflip', 'usage-gate-state.json');
  const previous = readJson(file);
  // Pause hub (docs/adr/2026-11-05-1849-pause-board-and-pause-hub-pause-new-work-by-hand.md) is a pause like the line's, its window 'manual'.
  if (gate.state === 'paused' && previous?.state !== 'paused') {
    const reason = gate.manual ? `The owner paused the hub ${gate.resets_at === FOREVER ? 'until they resume it' : `until ${gate.resets_at}`}.` : `Claude's ${gate.window === 'five_hour' ? '5-hour' : 'weekly'} usage reached the ${gate.pause_at}% line.`;
    audit(hubAudit(home), { call: 'usage-pause', result: 'paused', reason, inputs: { gate, previous: previous?.state ?? null } });
  }
  if (previous?.state === 'paused' && gate.state === 'normal') {
    const reason = previous.manual ? "The owner's pause of the hub ended, so every board was told." : `Claude's ${previous.window === 'five_hour' ? '5-hour' : 'weekly'} usage is under the line again, so every board was told.`;
    audit(hubAudit(home), { call: 'usage-resume', result: 'resumed', reason, inputs: { gate, previous: previous.manual ? 'manual' : previous.window } });
    await resume(previous.manual ? 'manual' : previous.window);
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(gate) + '\n');
  fs.renameSync(tmp, file);
}

// check(), which runs checkUsagePause on the gate readGate gives, one at a time. A call while one runs waits for it, then
// for one more check that reads the gate afresh, so a pause-line save always reaches usage-gate-state.json; calls made
// meanwhile share that one.
export function usagePauseChecks({ readGate, resume }) {
  let running = null;
  let next = null;
  const check = () => {
    if (running) return next ??= running.catch(() => {}).then(() => { next = null; return check(); });
    running = (async () => checkUsagePause({ gate: readGate(), resume }))().finally(() => { running = null; });
    return running;
  };
  return check;
}
