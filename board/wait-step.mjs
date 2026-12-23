// How a wait on the orchestrator (domain.mjs orchestratorWaitsOf and the waits beside it) is timed: whether it is
// owed, when it wakes the session and what colour it draws in.

// docs/adr/2026-12-07-2204-a-wait-is-timed-from-when-the-orchestrator-owes-it.md
// When the orchestrator has owed wait w, or null while it is in another's hands: a card's wait carries it (domain.mjs
// owedFrom), and a wait no other hand holds (a New task's intake, an event's, another board's question, a log record
// from before the stamp) is owed from its since.
export const owedSince = (w) => (w.owed === undefined ? w.since : w.owed);
const isOwed = (w) => owedSince(w) !== null;
// Whether a wait needs the orchestrator: any but limbo, the backlog, and one in another's hands, such as a checking wait
// while a lander lands. It starts a board's orchestrator (hub/sessions.mjs checkSessions) and wakes a session's first
// watcher (bin/wait-events.mjs).
export const needsOrchestrator = (w) => w.kind !== 'limbo' && isOwed(w);
// Whether wait w, as it joins the list or becomes owed, wakes the session: owed and not picked up, limbo too.
export const wakesNow = (w) => !w.picked && isOwed(w);

// docs/adr/2026-11-05-2358-nothing-waiting-on-the-orchestrator-is-missed.md
// How long a wait nobody picked up goes between wakes, and how long a picked-up one that stays open goes, from its pickup.
export const REWAKE_AFTER = 15 * 60000;
export const PICKED_REWAKE_AFTER = 60 * 60000;
// docs/adr/2026-11-18-1400-an-unread-request-re-wakes-the-orchestrator-in-1-minute-and-stop-names-it.md
// The waits that hold an owner's request (a reply on a task, a New task's intake), and how long one nobody has read
// (inbox read stamps it picked) goes between wakes.
export const REQUEST_KINDS = ['reply', 'slack', 'intake'];
export const REQUEST_REWAKE_AFTER = 1 * 60000;
// docs/adr/2026-11-06-1653-the-orchestrator-reviews-every-lane-on-a-schedule.md
// docs/adr/2026-11-16-1200-each-orchestrator-wait-carries-its-tone-from-the-server.md
// How long a wait goes before it reads red.
const RED_AFTER = 30 * 60000;
// The colour a wait draws in at now (AGENTS.md's colour priority): grey under REWAKE_AFTER, orange past it, red past
// RED_AFTER, from when the orchestrator owed it (owedSince). A limbo wait is the orchestrator's backlog, so it stays grey
// (docs/adr/2026-11-16-0856-the-waits-sheet-lists-one-row-per-card-for-what-the-orchestrator-owes-now.md), and so does
// a wait in another's hands.
export function waitTone(wait, now) {
  const owed = owedSince(wait);
  if (wait.kind === 'limbo' || owed === null) return 'grey';
  const age = now - Date.parse(owed);
  return age >= RED_AFTER ? 'red' : age >= REWAKE_AFTER ? 'orange' : 'grey';
}
// One check of the cards idle on the orchestrator, for the stored list (data/orchestrator-waits.json) and the current
// waits (orchestratorWaits) at now: each entry carries bumped, its last wake. A wait joins the list when
// its key, kind and since are new, and wakes the session then when wakesNow says so. One that joined in another's hands
// joins again as it becomes owed. It wakes again REWAKE_AFTER after its last wake, or once picked up,
// PICKED_REWAKE_AFTER after the later of
// its pickup and its last wake. A wait in another's hands (owedSince null) wakes nothing, and once owed counts
// from no earlier than then. Each entry carries tone, restamped on every check, so the stored list changes when a wait
// crosses a threshold. All the reminders share one clock: while the last one (lastAgain, an ISO time or null) is under
// REWAKE_AFTER old, due waits wake nothing, and the next reminder carries every wait due by then. An unread request
// (REQUEST_KINDS, not picked) keeps its own: it wakes REQUEST_REWAKE_AFTER after its last wake, and leaves the shared
// clock where it was.
// added names each card a joining wait wakes the session for; opened is each wait that joined, and
// cleared each stored one gone, with when it was picked up and the check's time
// (docs/adr/2026-11-16-1400-orchestrator-waits-keep-a-history-and-waits-history-audits-it.md).
// → {waits, added: [key], opened: [entry], cleared: [{...entry, cleared}], again: [{key, ref, kind, since, owed, next}],
// againAt}, each entry {key, ref, title, kind, since, owed, picked}
export function waitsStep(previous, current, now, lastAgain = null) {
  const at = now.toISOString();
  const same = (a, b) => a.key === b.key && a.kind === b.kind && a.since === b.since;
  const entry = (w) => ({ key: w.key, ref: w.ref, title: w.title, kind: w.kind, since: w.since, owed: owedSince(w), picked: w.picked ?? null });
  const added = [];
  const opened = [];
  const cleared = previous.filter((p) => !current.some((w) => same(p, w))).map((p) => ({ ...entry(p), cleared: at }));
  const again = [];
  let sharedWoke = false;
  const clockOpen = !lastAgain || now - Date.parse(lastAgain) >= REWAKE_AFTER;
  const waits = current.map((w) => {
    const was = previous.find((p) => same(p, w));
    if (!was || (!isOwed(was) && isOwed(w))) {
      opened.push(entry(w));
      if (wakesNow(w) && !added.includes(w.key)) added.push(w.key);
      return { ...w, tone: waitTone(w, now), bumped: at };
    }
    const owed = owedSince(w);
    const last = [...(w.picked ? [w.picked] : []), was.bumped, owed].filter(Boolean).map(String).sort().pop();
    const unread = !w.picked && REQUEST_KINDS.includes(w.kind);
    const due = owed !== null && now - Date.parse(last) >= (unread ? REQUEST_REWAKE_AFTER : !w.picked ? REWAKE_AFTER : PICKED_REWAKE_AFTER);
    const wakes = due && (unread || clockOpen);
    if (wakes) again.push({ key: w.key, ref: w.ref, kind: w.kind, since: w.since, owed, next: w.next });
    if (wakes && !unread) sharedWoke = true;
    return { ...w, tone: waitTone(w, now), bumped: wakes ? at : was.bumped };
  });
  return { waits, added, opened, cleared, again, againAt: sharedWoke ? at : lastAgain };
}
// A span of ms as whole minutes: "40m", "2h", "2h 5m".
export const spanWords = (ms) => {
  const minutes = Math.floor(ms / 60000);
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h ? `${h}h${m ? ` ${m}m` : ''}` : `${m}m`;
};
