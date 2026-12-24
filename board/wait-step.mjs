// How a wait on the orchestrator (domain.mjs orchestratorWaitsOf and the waits beside it) is timed: whether it is
// owed, when it wakes the session and what colour it draws in. What each kind says of itself is wait-kinds.mjs's.
import { WAIT_KINDS, waitKind } from './wait-kinds.mjs';

// docs/adr/2026-12-07-2204-a-wait-is-timed-from-when-the-orchestrator-owes-it.md
// When the orchestrator has owed wait w, or null while it is in another's hands: a card's wait carries it (domain.mjs
// owedFrom), and a wait no other hand holds (a New task's intake, an event's, another board's question, a log record
// from before the stamp) is owed from its since.
export const owedSince = (w) => (w.owed === undefined ? w.since : w.owed);
const isOwed = (w) => owedSince(w) !== null;
// Whether a wait needs the orchestrator: any but one in another's hands, such as a checking wait while a lander lands. It
// starts a board's orchestrator (hub/sessions.mjs checkSessions, on the stored list, where a kind an older board wrote
// has no row and needs nobody) and wakes a session's first watcher (bin/wait-events.mjs).
export const needsOrchestrator = (w) => Object.hasOwn(WAIT_KINDS, w.kind) && isOwed(w);

// docs/adr/2026-11-05-2358-nothing-waiting-on-the-orchestrator-is-missed.md
// How long a wait nobody picked up goes between wakes, and how long a picked-up one that stays open goes, from its pickup.
export const REWAKE_AFTER = 15 * 60000;
export const PICKED_REWAKE_AFTER = 60 * 60000;
// How long the board server has to start a build again before its wait is the orchestrator's: from a builder resume's
// rerun mark, or from the end of the hold that kept the launch.
export const RESUME_GRACE = 5 * 60000;
// docs/adr/2026-11-18-1400-an-unread-request-re-wakes-the-orchestrator-in-1-minute-and-stop-names-it.md
// Whether wait w holds an owner's request (WAIT_KINDS request) nobody has read (inbox read stamps it picked), and how
// long such a one goes between wakes.
export const unreadRequest = (w) => !w.picked && Boolean(waitKind(w.kind).request);
export const REQUEST_REWAKE_AFTER = 1 * 60000;
// docs/adr/2026-11-06-1653-the-orchestrator-reviews-every-lane-on-a-schedule.md
// docs/adr/2026-11-16-1200-each-orchestrator-wait-carries-its-tone-from-the-server.md
// How long a wait goes before it reads red.
const RED_AFTER = 30 * 60000;
// The colour a wait draws in at now (AGENTS.md's colour priority): grey under REWAKE_AFTER, orange past it, red past
// RED_AFTER, from when the orchestrator owed it (owedSince). One in another's hands stays grey.
export function waitTone(wait, now) {
  const owed = owedSince(wait);
  if (owed === null) return 'grey';
  const age = now - Date.parse(owed);
  return age >= RED_AFTER ? 'red' : age >= REWAKE_AFTER ? 'orange' : 'grey';
}
// [A step the board doesn't take in 15 minutes is the orchestrator's](../docs/adr/2026-12-23-1900-a-step-the-board-doesnt-take-in-15-minutes-is-the-orchestrators.md)
// Wait w as this check times it. One on a step the board could take now (board-steps.mjs free, its Next once owed) keeps
// since when in the stored list (freeSince, was's), and is owed REWAKE_AFTER after that, a pickup from before then being
// none of this wait's.
// [A wait on a launch a hold keeps is the board's until the hold ends](../docs/adr/2026-12-24-1221-a-wait-on-a-launch-a-hold-keeps-is-the-boards.md)
// One a hold keeps carries held (launch-holds.mjs). The stored list keeps when the hold ended (heldUntil), and the wait
// is owed from then, once the board has had RESUME_GRACE to start the launch.
function timed(w, was, now) {
  const heldUntil = w.held ? null : was?.held ? now.toISOString() : was?.heldUntil;
  if (heldUntil && isOwed(w)) {
    if (now.getTime() - Date.parse(heldUntil) < RESUME_GRACE) return { ...w, owed: null, heldUntil };
    const owed = [heldUntil, String(owedSince(w))].sort()[1];
    return { ...w, owed, picked: w.picked >= owed ? w.picked : null, heldUntil };
  }
  if (!w.free) return w;
  const { free, ...wait } = w;
  const freeSince = was?.freeSince ?? now.toISOString();
  const due = Date.parse(freeSince) + REWAKE_AFTER;
  if (now.getTime() < due) return { ...wait, owed: null, freeSince };
  const owed = new Date(due).toISOString();
  return { ...wait, owed, picked: wait.picked >= owed ? wait.picked : null, next: free, freeSince };
}
// One check of the cards idle on the orchestrator, for the stored list (data/orchestrator-waits.json) and the current
// waits (orchestratorWaits) at now: each entry carries bumped, its last wake. A wait opens when
// its key, kind and since are new, and one that joined in another's hands opens again as it becomes owed. It wakes the
// session then when it is owed, not picked up and its kind wakes at once; any other opens quietly. It wakes again
// REWAKE_AFTER after its last wake, or once picked up, PICKED_REWAKE_AFTER after the later of
// its pickup and its last wake. A kind marked once never wakes again. A wait in another's hands (owedSince null) wakes nothing, and once owed counts
// from no earlier than then. Each entry carries its kind's step, and tone, restamped on every check, so the stored list
// changes when a wait crosses a threshold. All the reminders share one clock: while the last one (lastAgain, an ISO time
// or null) is under REWAKE_AFTER old, due waits wake nothing, and the next reminder carries every wait due by then. An
// unread request keeps its own: it wakes REQUEST_REWAKE_AFTER after its last wake, and leaves the shared
// clock where it was.
// turn is the session's turn, {endedAt, owing}: endedAt when it ended (hub/boards.mjs sessionTurn), null while it goes on,
// and owing the keys of the cards holding a message read with no answer; turn is null when nothing tells of one. A
// request read on such a card wakes nothing while the turn goes on, and REQUEST_REWAKE_AFTER after the later of its
// end and the wait's last wake, on its own clock too
// (docs/adr/2026-12-24-0036-a-message-read-and-not-answered-reminds-a-minute-after-the-turn-ends.md).
// waking is each wait that opened and wakes the session, quiet each other one that opened, and
// cleared each stored one gone, with when it was picked up and the check's time
// (docs/adr/2026-11-16-1400-orchestrator-waits-keep-a-history-and-waits-history-audits-it.md).
// → {waits, waking: [entry], quiet: [entry], cleared: [{...entry, cleared}], again: [{key, ref, kind, since, owed,
// next}], againAt}, each entry {key, ref, title, kind, since, owed, picked}
export function waitsStep(previous, current, now, lastAgain = null, turn = null) {
  const at = now.toISOString();
  const same = (a, b) => a.key === b.key && a.kind === b.kind && a.since === b.since;
  const entry = (w) => ({ key: w.key, ref: w.ref, title: w.title, kind: w.kind, since: w.since, owed: owedSince(w), picked: w.picked ?? null });
  const waking = [];
  const quiet = [];
  const cleared = previous.filter((p) => !current.some((w) => same(p, w))).map((p) => ({ ...entry(p), cleared: at }));
  const again = [];
  let sharedWoke = false;
  const clockOpen = !lastAgain || now - Date.parse(lastAgain) >= REWAKE_AFTER;
  const waits = current.map((seen) => {
    const was = previous.find((p) => same(p, seen));
    const w = timed(seen, was, now);
    const { step, wakes, once } = waitKind(w.kind);
    if (!was || (!isOwed(was) && isOwed(w))) {
      (isOwed(w) && !w.picked && wakes === 'at once' ? waking : quiet).push(entry(w));
      return { ...w, step, tone: waitTone(w, now), bumped: at };
    }
    const owed = owedSince(w);
    const last = [...(w.picked ? [w.picked] : []), was.bumped, owed].filter(Boolean).map(String).sort().pop();
    const left = Boolean(turn && w.picked && waitKind(w.kind).request && turn.owing.includes(w.key));
    // A request is on its own clock while unread, and once read and left with no answer.
    const own = unreadRequest(w) || left;
    const from = left && turn.endedAt > last ? turn.endedAt : last;
    const due = !once && owed !== null && !(left && !turn.endedAt)
      && now - Date.parse(from) >= (own ? REQUEST_REWAKE_AFTER : !w.picked ? REWAKE_AFTER : PICKED_REWAKE_AFTER);
    const reminds = due && (own || clockOpen);
    if (reminds) again.push({ key: w.key, ref: w.ref, kind: w.kind, since: w.since, owed, next: w.next });
    if (reminds && !own) sharedWoke = true;
    return { ...w, step, tone: waitTone(w, now), bumped: reminds ? at : was.bumped };
  });
  return { waits, waking, quiet, cleared, again, againAt: sharedWoke ? at : lastAgain };
}
// A span of ms as whole minutes: "40m", "2h", "2h 5m".
export const spanWords = (ms) => {
  const minutes = Math.floor(ms / 60000);
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h ? `${h}h${m ? ` ${m}m` : ''}` : `${m}m`;
};
