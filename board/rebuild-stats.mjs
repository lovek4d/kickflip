// docs/adr/2026-12-09-2100-the-board-server-counts-its-rebuilds.md
// The board server's count of its own rebuilds: each sharedBoard build with its cause (the parts of its key that
// moved: the data version, the outside data, or the stamp of a file), the request that asked for it, and its time,
// kept for the last WINDOW_MS as a rolling summary the server serves at /api/rebuilds.
import { AsyncLocalStorage } from 'node:async_hooks';
import { inCause } from './cause.mjs';

export const WINDOW_MS = 10 * 60 * 1000;
const TOP = 5;
// The data/<name>.json marks of the orchestrator's work, each a part of the key by its stamp.
export const MARK_FILES = ['acted-on', 'delivered', 'messages', 'topic'];
// sharedBoard's key, part by part.
export const KEY_PARTS = ['version', 'outside', 'replies', ...MARK_FILES, 'watcher'];
const asking = new AsyncLocalStorage();

// Runs fn with label ("GET /api/board") as the request every rebuild it starts is counted against, and as what it
// runs for (cause.mjs).
export const askedBy = (label, fn) => asking.run(label, () => inCause(label, fn));

// The names of the key's parts that differ between the build before and this one; the first build is 'first'.
export function causesOf(before, now) {
  if (!before) return ['first'];
  return KEY_PARTS.filter((_, i) => before[i] !== now[i]);
}

const percentile = (sorted, p) => sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)];

export function createRebuildStats({ now = () => Date.now() } = {}) {
  let rebuilds = [];
  const top = (namesOf) => {
    const counts = new Map();
    for (const r of rebuilds) for (const k of namesOf(r)) counts.set(k, (counts.get(k) ?? 0) + 1);
    return [...counts].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, TOP).map(([name, count]) => ({ name, count }));
  };
  // One rebuild: its causes (names) and ms, against the request asking for it (the board's own work names none).
  // The list holds only the last WINDOW_MS, dropped here as each is added, so a board nobody reads it from stays small.
  const withinWindow = () => { const cutoff = now() - WINDOW_MS; rebuilds = rebuilds.filter((r) => r.at >= cutoff); };
  const record = (causes, ms) => { withinWindow(); rebuilds.push({ at: now(), causes, request: asking.getStore() ?? 'board', ms }); };
  return {
    record,
    // Counts the build once it is built, its key parts the one before's and now's.
    time(built, before, parts) {
      const causes = causesOf(before, parts);
      const began = performance.now();
      built.then(() => record(causes, performance.now() - began), () => {});
    },
    summary() {
      withinWindow();
      const times = rebuilds.map((r) => r.ms).sort((a, b) => a - b);
      const minutes = Math.max(1, (now() - (rebuilds[0]?.at ?? now())) / 60000);
      return {
        windowMs: WINDOW_MS,
        count: rebuilds.length,
        perMinute: Math.round((rebuilds.length / minutes) * 100) / 100,
        totalMs: Math.round(times.reduce((a, b) => a + b, 0)),
        p50Ms: times.length ? Math.round(percentile(times, 0.5)) : 0,
        p95Ms: times.length ? Math.round(percentile(times, 0.95)) : 0,
        causes: top((r) => r.causes),
        requests: top((r) => [r.request]),
      };
    },
  };
}
