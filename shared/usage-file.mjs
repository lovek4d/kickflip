// docs/adr/2026-12-24-2140-the-hub-reads-usage-first-each-beat-and-everything-else-reads-that-figure.md
// ~/.claude/kickflip/usage.json, the one place Claude's usage is kept: {claude: {five_hour, seven_day, at, dated?,
// session?}}, each window {used_percentage, resets_at}. The hub saves the run logs' figure there (hub/usage.mjs
// saveRunUsage) and the status line its own (bin/statusline.mjs); every reader takes it from there. The status line loads
// this on each redraw, so it imports nothing of kickflip's.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const usageFile = (home = os.homedir()) => path.join(home, '.claude', 'kickflip', 'usage.json');

// One window's reported reset drifts by seconds between readings.
const SAME_WINDOW_MS = 180_000;
const resetOf = (window) => (window.resets_at ? Date.parse(window.resets_at) : -Infinity);

// Whether next's window is later than prev's, or the same one with a higher figure.
function raises(next, prev) {
  const later = resetOf(next) - resetOf(prev);
  return Math.abs(later) > SAME_WINDOW_MS ? later > 0 : next.used_percentage > prev.used_percentage;
}

// The file's data; {} for none or one that doesn't parse. A read that fails throws, so nothing is saved over it.
function readSaved(file) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return {}; throw e; }
  try {
    const data = JSON.parse(text);
    return data && typeof data === 'object' && !Array.isArray(data) ? data : {};
  } catch { return {}; }
}

// Saves reading {five_hour, seven_day, at, dated?, session?} window by window, and nothing when no window of it takes the
// saved one's place. dated: at is when Claude gave the figure, as a run log's event says. A status line's isn't, since an
// idle session redraws an old figure at the time now.
// - A dated reading newer than the saved one is the latest thing Claude said: it replaces it, whatever its window or size.
// - A dated reading no newer than a dated one changes nothing.
// - Any other only raises (raises).
// The hub and the status lines write with no lock: a write lost to another is put right by the next reading.
export function saveClaudeUsage(reading, { home = os.homedir() } = {}) {
  const file = usageFile(home);
  const data = readSaved(file);
  const saved = data.claude ?? {};
  const latest = Boolean(reading.dated) && !(Date.parse(reading.at) <= Date.parse(saved.at));
  const superseded = Boolean(reading.dated && saved.dated) && !latest;
  const takes = (key) => {
    if (reading[key]?.used_percentage == null) return false;
    if (saved[key]?.used_percentage == null) return true;
    return latest || (!superseded && raises(reading[key], saved[key]));
  };
  const taken = ['five_hour', 'seven_day'].filter(takes);
  if (!taken.length) return;
  const window = (key) => (taken.includes(key) ? reading : saved)[key] ?? null;
  const { dated: _, ...rest } = reading;
  const claude = {
    ...rest, five_hour: window('five_hour'), seven_day: window('seven_day'),
    at: Date.parse(saved.at) > Date.parse(reading.at) ? saved.at : reading.at,
    ...((latest || superseded) && { dated: true }),
  };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify({ ...data, claude }, null, 2) + '\n', { mode: 0o600 });
    fs.renameSync(tmp, file);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}
