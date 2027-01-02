// How a wait on the orchestrator (domain.mjs orchestratorWaitsOf and the waits beside it) is timed: whether it is
// owed, when it wakes the session and what colour it draws in. What each kind says of itself is wait-kinds.mjs's, and
// whose a card's wait is, wait-owed.mjs's.
import { WAIT_KINDS, waitKind } from './wait-kinds.mjs';

// docs/adr/2026-12-07-2204-a-wait-is-timed-from-when-the-orchestrator-owes-it.md
// When the orchestrator has owed wait w, or null while it is in another's hands: a card's wait carries it (wait-owed.mjs
// cardWait), and a wait no other hand holds (a New task's intake, an event's, another board's question) is owed from
// its since.
export const owedSince = (w) => (w.owed === undefined ? w.since : w.owed);
const isOwed = (w) => owedSince(w) !== null;
// Whether a wait needs the orchestrator: any but one in another's hands, such as a checking wait while a lander lands. It
// starts a board's orchestrator (hub/sessions.mjs checkSessions, on the stored list, where a kind an older board wrote
// has no row and needs nobody) and wakes a session's first watcher (bin/wait-events.mjs).
export const needsOrchestrator = (w) => Object.hasOwn(WAIT_KINDS, w.kind) && isOwed(w);
// Whether wait w holds words the owner wrote that nobody has read (inbox read stamps it picked), which the Stop hook names.
export const unreadRequest = (w) => !w.picked && waitKind(w.kind).request === 'words';

// [The owner's acts remind in a minute, the rest in ten](../docs/adr/2026-12-24-1322-the-owners-acts-remind-in-a-minute-the-rest-in-ten.md)
// How long an owed wait goes between wakes: one on the owner's act with no answer (request), and any other. The longer
// is also when a wait reads orange and how long the board has for a step it could take, a dead build's relaunch
// included (silence.mjs).
export const REQUEST_REMIND_AFTER = 60000;
export const REMIND_AFTER = 10 * 60000;
// [A reminder about something already seen comes less and less often](../docs/adr/2027-01-01-2216-a-reminder-about-something-already-seen-comes-less-and-less-often.md)
// The longest a wait goes between wakes.
export const REMIND_AT_MOST = 4 * 60 * 60000;
// How long wait w goes from its last wake to its next, in ms, after reminded reminders since it was picked up or last
// changed: one picked up twice as long each time, up to REMIND_AT_MOST, and any other as long as the first.
export const remindAfter = (w, reminded = 0) => (w.request ? REQUEST_REMIND_AFTER
  : w.picked ? Math.min(REMIND_AFTER * 2 ** reminded, REMIND_AT_MOST) : REMIND_AFTER);
// What a wait says that its reminders go by: a change to any of it is news, and its reminders start again.
const SAYS = ['next', 'picked', 'owed', 'request'];
const changed = (was, w) => SAYS.some((field) => (was[field] ?? null) !== (w[field] ?? null));
// How long the session has after its turn ends before anything reminds it.
const TURN_REST = 60000;
// docs/adr/2026-11-16-1200-each-orchestrator-wait-carries-its-tone-from-the-server.md
// How long a wait goes before it reads red.
const RED_AFTER = 30 * 60000;
// The colour a wait draws in at now (AGENTS.md's colour priority): grey under REMIND_AFTER, orange past it, red past
// RED_AFTER, from when the orchestrator owed it (owedSince). One in another's hands stays grey.
export function waitTone(wait, now) {
  const owed = owedSince(wait);
  if (owed === null) return 'grey';
  const age = now - Date.parse(owed);
  return age >= RED_AFTER ? 'red' : age >= REMIND_AFTER ? 'orange' : 'grey';
}
// [A step the board doesn't take in 15 minutes is the orchestrator's](../docs/adr/2026-12-23-1900-a-step-the-board-doesnt-take-in-15-minutes-is-the-orchestrators.md)
// Wait w as this check times it. One on a step the board could take now (board-steps.mjs free, its Next once owed) keeps
// since when in the stored list (freeSince, was's), and is owed REMIND_AFTER after that, a pickup from before then being
// none of this wait's.
function timed(w, was, now) {
  if (!w.free) return w;
  const { free, ...wait } = w;
  const freeSince = was?.freeSince ?? now.toISOString();
  const due = Date.parse(freeSince) + REMIND_AFTER;
  if (now.getTime() < due) return { ...wait, owed: null, freeSince };
  const owed = new Date(due).toISOString();
  return { ...wait, owed, picked: wait.picked >= owed ? wait.picked : null, next: free, freeSince };
}
// One check of the waits on the orchestrator, from the stored list (previous, data/orchestrator-waits.json) and the
// current ones (orchestratorWaits) at now: each entry carries its kind's step, its tone, and bumped, its last wake.
// A wait opens when its key, kind and since are new, and one that joined in another's hands opens again as it becomes
// owed. It wakes the session then when it is owed, not picked up and its kind wakes at once; any other opens quietly.
// An owed wait falls due remindAfter the later of its last wake and when it became owed, unless its kind is marked once,
// and the reminder names each wait due. reminded counts a picked-up wait's reminders; one that changes after any loses the
// count, and counts from the change. None comes while the session's turn goes on, or in the TURN_REST after it ends: turn is {endedAt}
// (hub/boards.mjs sessionTurn), endedAt null while it goes on, or null when nothing tells of one, which holds nothing.
// waking is each wait that opened and wakes the session, quiet each other one that opened, and cleared each stored one
// gone, with when it was picked up and the check's time.
// → {waits, waking: [entry], quiet: [entry], cleared: [{...entry, cleared}], again: [{key, ref, kind, since, owed,
// next}]}, each entry {key, ref, title, kind, since, owed, picked}
export function waitsStep(previous, current, now, turn = null) {
  const at = now.toISOString();
  const same = (a, b) => a.key === b.key && a.kind === b.kind && a.since === b.since;
  const entry = (w) => ({ key: w.key, ref: w.ref, title: w.title, kind: w.kind, since: w.since, owed: owedSince(w), picked: w.picked ?? null });
  const cleared = previous.filter((p) => !current.some((w) => same(p, w))).map((p) => ({ ...entry(p), cleared: at }));
  const seen = current.map((c) => {
    const was = previous.find((p) => same(p, c));
    const w = timed(c, was, now);
    const opens = !was || (!isOwed(was) && isOwed(w));
    const anew = opens || (was.reminded && changed(was, w));
    return { w, opens, bumped: anew ? at : was.bumped ?? was.since, reminded: anew ? 0 : was.reminded ?? 0, reminds: !opens && isOwed(w) && !waitKind(w.kind).once };
  });
  const opened = seen.filter((s) => s.opens);
  const wakes = ({ w }) => isOwed(w) && !w.picked && waitKind(w.kind).wakes === 'at once';
  const due = ({ w, bumped, reminded }) => now - Math.max(Date.parse(bumped), Date.parse(owedSince(w))) >= remindAfter(w, reminded);
  const resting = turn && !(turn.endedAt && now - Date.parse(turn.endedAt) >= TURN_REST);
  const again = resting ? [] : seen.filter((s) => s.reminds && due(s));
  // The stored entry of a wait seen, with this check's reminder in it.
  const stored = (s) => {
    const named = again.includes(s);
    const reminded = s.reminded + (named && s.w.picked && !s.w.request ? 1 : 0);
    return { ...s.w, step: waitKind(s.w.kind).step, tone: waitTone(s.w, now), bumped: named ? at : s.bumped, ...(reminded ? { reminded } : {}) };
  };
  return {
    waits: seen.map(stored),
    waking: opened.filter(wakes).map((s) => entry(s.w)),
    quiet: opened.filter((s) => !wakes(s)).map((s) => entry(s.w)),
    cleared,
    again: again.map(({ w }) => ({ key: w.key, ref: w.ref, kind: w.kind, since: w.since, owed: owedSince(w), next: w.next })),
  };
}
// A span of ms as whole minutes: "40m", "2h", "2h 5m".
export const spanWords = (ms) => {
  const minutes = Math.floor(ms / 60000);
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h ? `${h}h${m ? ` ${m}m` : ''}` : `${m}m`;
};
