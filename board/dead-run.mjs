// [One rule says what happens to a run that died](../docs/adr/2026-12-31-1530-one-rule-says-what-happens-to-a-run-that-died.md)
// What the board does with a run it launched whose process has gone: launch it again once, hand it back or wait. The
// passes carry it out: runs.mjs reviveBuilders and launchRebases, and land-pass.mjs launchLanders through landStep.

// kind is build, rebase or land. launched is whether a run was launched for this work before, alive whether that one
// works (run-alive.mjs runWorks), limited whether it ended on a usage limit Keep going leaves (a land's or rebase's on a busy host's
// refusal too), relaunched the launches after the first (a build's entry keeps whether there was one), and held the
// words for what holds a launch of it now, or null.
// - running: it works.
// - limited: a build ended on the usage limit. It pauses until the reset, then carries on in its own session.
// - fault: it went again after its relaunch, so it is handed back. A hold keeps a build's hand-back waiting.
// - held: its launch waits for the hold to end.
// - launch: never launched, or gone the first time. A limited one spends no relaunch.
// → {step, relaunched, held?}, relaunched the count to keep with a launch now
/** @param {{kind: 'build' | 'rebase' | 'land', launched?: boolean, alive?: boolean, limited?: unknown, relaunched?: number | boolean, held?: string | boolean | null}} run */
export function runStep({ kind, launched = true, alive = false, limited = false, relaunched: before = 0, held = null }) {
  const relaunched = Number(before);
  const build = kind === 'build';
  if (launched && alive) return { step: 'running', relaunched };
  if (build && launched && limited) return { step: 'limited', relaunched };
  if (launched && relaunched && !limited && !(build && held)) return { step: 'fault', relaunched };
  if (held) return { step: 'held', held, relaunched };
  return { step: 'launch', relaunched: launched && !limited ? relaunched + 1 : relaunched };
}

// runStep for a tracked build, entry headless-builders.json's with trackedRun's alive and limited, on card key, with
// buildSets's sets, for the relaunch pass and the launches due (domain.mjs launchesDue) alike. Before it: drop (its
// record closed), stopped (the orchestrator stopped it: handed back) and keep (paused or blocked, or handed back already).
/** @param {string} key @param {any} entry @param {ReturnType<typeof buildSets>} sets @param {string | boolean | null} [held] */
export function buildStep(key, entry, { open, stopped, paused }, held = null) {
  const relaunched = Number(entry.relaunched ?? 0);
  if (!open.has(key)) return { step: 'drop', relaunched };
  if (stopped.has(key)) return { step: 'stopped', relaunched };
  if (paused.has(key) || entry.handedBack) return { step: 'keep', relaunched };
  return runStep({ kind: 'build', launched: entry.pid !== null, alive: entry.alive, limited: entry.limited, relaunched, held });
}
// For built items, the cards buildStep reads: open, with a build record open; stopped, whose run the orchestrator
// stopped (builderOf); paused, whose build is paused or which a block holds, which its block's end relaunches.
export const buildSets = (items) => ({
  open: new Set(items.filter((c) => c.lane !== 'done' && c.builder && !c.builder.planner).map((c) => c.key)),
  stopped: new Set(items.filter((c) => c.builder?.stopped).map((c) => c.key)),
  paused: new Set(items.filter((c) => c.builder?.pause?.paused || c.blocked).map((c) => c.key)),
});
