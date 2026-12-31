// What the launches due on built items (domain.mjs launchesDue) say on their cards: the busy line of one the host holds,
// and whose the waits on a build about to start again are.

// docs/adr/2026-12-04-1930-a-busy-host-hold-draws-as-the-cards-live-status-line.md
const BUSY_CAUSES = { load: 'load', memory: 'memory', both: 'load and memory' };
const busyWords = (cause) => `Paused: this Mac is busy (${BUSY_CAUSES[cause]}). Starts when it's normal.`;
// Gives each card with a launch due that only the busy host holds its busyHold {words, since}, which the
// card draws as its live status line: a launch that builds, of a kind hostHold.kinds names (no pause would hold it once
// the host eases), on a card not on Force run. since is when that launch's wait
// began, or when the host turned busy if later. A red fault keeps the line. A card whose build's resume is so held is
// resumeBusy, red fault or not, which its paused footer reads (paused-build.mjs). hostHold is snapshot.mjs outsideData's.
export function busyHolds(items, { hostHold, due }) {
  if (!hostHold) return;
  const byKey = new Map(items.map((i) => [i.key, i]));
  for (const d of due) {
    const it = byKey.get(d.key);
    if (d.forced || d.finishing || !d.builds || !hostHold.kinds.includes(d.kind)) continue;
    if (d.run === 'resume' || d.run === 'rerun') it.resumeBusy = true;
    if (it.busyHold || it.builder?.loggedOut || it.builder?.failed || it.landLine?.tone === 'danger') continue;
    it.busyHold = { words: busyWords(hostHold.cause), since: [hostHold.since, d.from].filter(Boolean).sort().at(-1) };
  }
}

// [A due launch is the board's until it fails, and the failure is stored](../docs/adr/2026-12-24-2345-a-due-launch-is-the-boards-until-it-fails.md)
// The launches that start a card's own build again, which ends the waits whose row (wait-kinds.mjs) says 'restart' has them.
const STARTS = new Set(['resume', 'rerun', 'relaunch', 'restart']);
// → {due: the keys of the cards whose build the board is due to start again, failed: {at, error} of each whose last try
// at it failed, by key}
export function buildStarts(launches) {
  const starts = launches.filter((d) => STARTS.has(d.run));
  return { due: new Set(starts.map((d) => d.key)), failed: new Map(starts.filter((d) => d.failed).map((d) => [d.key, d.failed])) };
}
// A failure as a launch's request keeps it: error's words, and when it first failed, so that a later try failing too
// opens no second wait. was is the request's last one, if any.
export const launchFailure = (error, was) => ({ at: was?.at ?? new Date().toISOString(), error: error.message });
