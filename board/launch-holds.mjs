// What the holds keep of the launches due on built items (domain.mjs launchesDue): the card's busy line, and which cards'
// waits on a launch are the board's while a hold keeps it.

// docs/adr/2026-12-04-1930-a-busy-host-hold-draws-as-the-cards-live-status-line.md
const BUSY_CAUSES = { load: 'load', memory: 'memory', both: 'load and memory' };
const busyWords = (cause) => `Held: this Mac is busy (${BUSY_CAUSES[cause]}). Starts when it's normal.`;
// Gives each card with a launch due that only the busy host holds its busyHold {words, since}, which the
// card draws as its live status line: a launch of a kind hostHold.kinds names (no pause would hold it once the host
// eases), neither a bumped card's nor a planner's, which a busy host lets through. since is when that launch's wait
// began, or when the host turned busy if later. A red fault keeps the line. hostHold is snapshot.mjs outsideData's.
export function busyHolds(items, { hostHold, due }) {
  if (!hostHold) return;
  const byKey = new Map(items.map((i) => [i.key, i]));
  for (const d of due) {
    const it = byKey.get(d.key);
    if (it.busyHold || d.bumped || d.planner || !hostHold.kinds.includes(d.kind)) continue;
    if (it.builder?.loggedOut || it.builder?.failed || it.landLine?.tone === 'danger') continue;
    it.busyHold = { words: busyWords(hostHold.cause), since: [hostHold.since, d.from].filter(Boolean).sort().at(-1) };
  }
}

// [A wait on a launch a hold keeps is the board's until the hold ends](../docs/adr/2026-12-24-1221-a-wait-on-a-launch-a-hold-keeps-is-the-boards.md)
// The launches that start a card's own build again, and the kinds of wait they end: calls and checking are a
// handed-back build's, sent back by its rerun mark.
const RESTARTS = new Set(['rerun', 'relaunch', 'restart']);
export const ENDED_BY_RESTART = new Set(['resuming', 'calls', 'checking', 'stale', 'unblocked', 'unowned']);
// The keys of the cards whose build the board starts again once a hold ends: a usage pause, the hub's or a busy Mac.
// landHeld is snapshot.mjs outsideData's, what holds a launch of each kind.
export const heldRestarts = (due, landHeld) => new Set(due
  .filter((d) => RESTARTS.has(d.run) && (d.bumped ? landHeld?.bumped : landHeld)?.[d.kind]).map((d) => d.key));
