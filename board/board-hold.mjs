// [The logo's arrows show the state](../docs/adr/2026-12-26-0700-the-logos-arrows-show-the-state.md)
// What a busy host or a pause itself keeps from running on a built board, for which the logo's arrows pulse grey.
import { launchesDue, pullOf } from './domain.mjs';
import { newestBuild } from './land-records.mjs';
import { providerOf } from '../shared/run-log.mjs';

// A busy host keeps heavy work alone (host-eases.mjs): a task's whose newest status line says it waits for one, hostBusy
// being whether the host is busy now. One on Force run waits for none.
// A pause keeps what runs.mjs launchState says it holds of each kind, launch.pausing, or launch.pausingForced for a card on
// Force run. due is the board's launches due (launchesDue). The launches held are the ones that list has with no pause
// standing, so a run a pause stopped is among them, and of the ready tasks only those with a free slot (pullOf pulls).
// Held too are a land whose step says so (land-step.mjs).
// → 'busy' while the busy host keeps any of it, else 'paused' while a pause does, else null
/** @param {any[]} items @param {{hostBusy?: boolean, launch?: any, threads?: any}} snapshot @param {any[]} due */
export function boardHold(items, { hostBusy = false, launch = {}, threads = {} }, due) {
  const waits = (it) => it.lane !== 'done' && !it.forcedAt && threads[it.key]?.findLast((m) => m.kind === 'status')?.hostBusy;
  if (hostBusy && items.some(waits)) return 'busy';
  if (!launch.pausing) return null;
  const paused = (onForce, kind = 'claude') => (onForce ? launch.pausingForced : launch.pausing)[kind];
  const name = (d) => [d.run, d.key, d.name, d.queuedKey, d.agent].join(' ');
  const goes = new Set(due.map(name));
  const { pulls } = pullOf(items, { cap: launch.cap, hold: launch.hold });
  const starts = launchesDue(items, { ...launch, pausing: {}, pausingForced: {}, now: Infinity }).filter((d) => d.run !== 'pull' || pulls.includes(d.key));
  // One that isn't due though nothing holds its kind waits for the usage limit that stopped it to reset.
  const held = starts.some((d) => paused(d.forced, d.kind) || !goes.has(name(d)))
    || items.some((it) => it.land?.hold?.step === 'held' && paused(it.forcedAt, providerOf(newestBuild(it.agents)?.kind)));
  return held ? 'paused' : null;
}
