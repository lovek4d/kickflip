// [The logo's arrows show the state](../docs/adr/2026-12-26-0700-the-logos-arrows-show-the-state.md)
// What a pause or a busy host itself keeps from running on a built board, for which the logo's arrows pulse grey.
import { launchesDue, pullOf } from './domain.mjs';
import { newestBuild } from './land-records.mjs';
import { providerOf } from '../shared/run-log.mjs';

// launchHolds is snapshot.mjs outsideData's, what holds each kind of launch now, and due the board's launches due
// (launchesDue). The launches held are the ones that list has with no pause standing, so a run a pause stopped is among
// them, and of the ready tasks only those with a free slot (pullOf pulls). Held too are a land whose step says so
// (land-step.mjs), and heavy work whose newest line says it waits for a busy host to ease (test-runs.mjs untilHostEases).
// → 'busy' while the busy host keeps any of it, else 'paused' while a pause does, else null
// A card on Force run reads what holds a forced one, forced.launchHolds.
/** @param {any[]} items @param {{launchHolds?: any, forced?: any, launch?: any, threads?: any}} snapshot @param {any[]} due */
export function boardHold(items, { launchHolds, forced, launch = {}, threads = {} }, due) {
  if (!launchHolds) return null;
  const holdOn = (onForce, kind = 'claude', how = 'build') => {
    const holds = onForce ? forced.launchHolds : launchHolds;
    return (holds[kind] ?? holds.claude)[how];
  };
  const name = (d) => [d.run, d.key, d.name, d.queuedKey, d.agent].join(' ');
  const goes = new Set(due.map(name));
  const { pulls } = pullOf(items, { cap: launch.cap, hold: launch.hold });
  const starts = launchesDue(items, { ...launch, pausing: {}, pausingForced: {}, now: Infinity }).filter((d) => d.run !== 'pull' || pulls.includes(d.key))
    // One that isn't due though nothing holds its kind waits for the usage limit that stopped it to reset.
    .map((d) => holdOn(d.forced, d.kind, d.builds ? 'build' : 'other') ?? (goes.has(name(d)) ? null : 'paused'));
  const lands = items.filter((it) => it.land?.hold?.step === 'held').map((it) => holdOn(it.forcedAt, providerOf(newestBuild(it.agents)?.kind)));
  const tests = items.filter((it) => it.lane !== 'done' && threads[it.key]?.findLast((m) => m.kind === 'status')?.hostBusy).map((it) => holdOn(it.forcedAt));
  const holds = [...starts, ...lands, ...tests];
  return ['busy', 'paused'].find((hold) => holds.includes(hold)) ?? null;
}
