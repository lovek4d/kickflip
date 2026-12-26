// [The logo's arrows show the state](../docs/adr/2026-12-26-0700-the-logos-arrows-show-the-state.md)
// What a pause or a busy host itself keeps from running on a built board, for which the logo's arrows pulse grey.
import { launchesDue, pullOf } from './domain.mjs';
import { newestBuild } from './land-records.mjs';
import { providerOf } from '../shared/run-log.mjs';

// launchHolds is snapshot.mjs outsideData's, what holds each kind of launch now, and due the board's launches due
// (launchesDue). The launches held are the ones that list has with no pause standing, so a run a pause stopped is among
// them, and of the ready tasks only those with a free slot (pullOf pulls). Held too are a land whose step says so
// (land-step.mjs), and a test run whose newest line says it waits for a busy host to ease (test-runs.mjs untilHostEases).
// → 'busy' while the busy host keeps any of it, else 'paused' while a pause does, else null
/** @param {any[]} items @param {{launchHolds?: any, launch?: any, threads?: any}} snapshot @param {any[]} due */
export function boardHold(items, { launchHolds, launch = {}, threads = {} }, due) {
  if (!launchHolds) return null;
  const holdOn = (kind, how) => (launchHolds[kind] ?? launchHolds.claude)[how];
  const buildHold = (it, kind = 'claude') => holdOn(kind, it.bumpedAt ? 'bumped' : 'build');
  const name = (d) => [d.run, d.key, d.name, d.queuedKey, d.agent].join(' ');
  const goes = new Set(due.map(name));
  const { pulls } = pullOf(items, { cap: launch.cap, hold: launch.hold });
  const starts = launchesDue(items, { ...launch, pausing: {}, now: Infinity }).filter((d) => d.run !== 'pull' || pulls.includes(d.key))
    // One that isn't due though nothing holds its kind waits for the usage limit that stopped it to reset.
    .map((d) => holdOn(d.kind, d.planner ? 'planner' : d.bumped ? 'bumped' : 'build') ?? (goes.has(name(d)) ? null : 'paused'));
  const lands = items.filter((it) => it.land?.hold?.step === 'held').map((it) => buildHold(it, providerOf(newestBuild(it.agents)?.kind)));
  const tests = items.filter((it) => it.lane !== 'done' && threads[it.key]?.findLast((m) => m.kind === 'status')?.hostBusy).map((it) => buildHold(it));
  const holds = [...starts, ...lands, ...tests];
  return ['busy', 'paused'].find((hold) => holds.includes(hold)) ?? null;
}
