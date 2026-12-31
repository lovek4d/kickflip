// What the board server does with a tracked headless build, one decision for the relaunch pass (runs.mjs
// reviveBuilders) and the launches due (domain.mjs launchesDue).

// entry is runs.mjs headless-builders.json's, with alive whether it works (run-alive.mjs runWorks) and limited whether
// its run ended on the usage limit, on card key, with sets reviveSets's: drop (its record closed), stopped (the
// orchestrator stopped it: handed back), keep (paused or blocked, running, or handed back already), limited (paused
// until the limit resets), handBack (gone again after its relaunch) or launch (never launched, or gone the first time).
// A hold keeps a handBack or launch as it is.
export function reviveStep(key, entry, { open, stopped, paused }) {
  if (!open.has(key)) return 'drop';
  if (stopped.has(key)) return 'stopped';
  if (paused.has(key) || (entry.pid !== null && entry.alive) || entry.handedBack) return 'keep';
  if (entry.pid !== null && entry.limited) return 'limited';
  return entry.pid !== null && entry.relaunched ? 'handBack' : 'launch';
}
// For built items, the cards reviveStep reads: open, with a build record open; stopped, whose run the orchestrator
// stopped (builderOf); paused, whose build is paused or which a block holds, which its block's end relaunches.
export const reviveSets = (items) => ({
  open: new Set(items.filter((c) => c.lane !== 'done' && c.builder && !c.builder.planner).map((c) => c.key)),
  stopped: new Set(items.filter((c) => c.builder?.stopped).map((c) => c.key)),
  paused: new Set(items.filter((c) => c.builder?.pause?.paused || c.blocked).map((c) => c.key)),
});
