// What a card's run records say of its build's hand-back, verification and land. It imports no module that reads or
// writes files: domain.mjs, runs.mjs and the modules of a land read it.
import { hasPR } from '../shared/card-prs.mjs';
import { beside, builds, byLatestRun, HELPER, LANDER_AGENT } from './agent-kinds.mjs';
import { openLand } from './land-state.mjs';

// docs/adr/2026-11-03-0514-a-builder-records-its-judgment-calls-and-the-session-verifies-them.md
// A judgment call is one line a builder records as it decides (judgment-calls.mjs recordCall), kept on its record as
// {at, text, kind?, checks?}. The kinds are the calls the board acts on: a question the hand-back's Next asks the
// orchestrator to answer (runs.mjs handBackCalls), and a fix run's failing checks its change didn't cause (ci-fix.mjs
// excuseChecks).
/** @type {Readonly<Record<'question' | 'notCaused', string>>} */
export const CALL =Object.freeze({ question: 'question', notCaused: 'not-caused' });
// The session's `builder verified` stamps the record verified {at, note}, which covers every call made before it. land
// refuses while any record on the card has a call after its stamp. → those calls, or all with no stamp.
export const unverifiedCalls = (record) => (record?.calls || []).filter((c) => !record.verified || String(c.at) > String(record.verified.at));

// [A builder that comes up ends a failed land](../docs/adr/2026-12-31-0010-a-builder-that-comes-up-ends-a-failed-land.md)
// Whether the card's unfinished land is of a build that is only being checked: under its check, fixing what that found,
// or taken from it by a resume, never made ready to land. A stop of it fails no land.
export const onlyChecked = (land, records) => land?.state === 'checking' || (land?.state === 'fixing'
  && (land.from === 'check' || (land.from === 'orchestrator' && !(newestReady(records) && !records.some((r) => unverifiedCalls(r).length)))));

// [A task asked for Done owes nothing about its build](../docs/adr/2026-12-31-1524-a-task-asked-for-done-owes-nothing-about-its-build.md)
// Whether a built task's finished build is the orchestrator's to check: it reads checking (waitsOn), and the owner isn't
// asked for its Done (ownerWait), which neither landing nor resuming the build would answer.
export const awaitsCheck = (it) => it.waitsOn === 'checking' && it.ownerWait !== 'close';

// A helper's record never stands for the card's build, however late it ran
// ([One run holds a card at a time](../docs/adr/2026-12-15-2245-one-run-holds-a-card-at-a-time.md)), nor does an install's.
export const isBuild = (record) => builds(record) && record.kind !== 'install' && record.kind !== HELPER;
export const newestBuild = (agents) => agents.filter((a) => a?.started && isBuild(a)).sort(byLatestRun).at(-1);

// [A builder's resume is decided by its build, not its task's lane](../docs/adr/2026-12-31-0219-a-builders-resume-is-decided-by-its-build-not-its-tasks-lane.md)
// Whether a task's build can be started again, or told news: record is a build's that runs, handed back, is marked to
// resume (rerun) or was stopped, or land, the task's unfinished one (land-state.mjs openLand), is its to finish. lanes are
// the task's, as stored and as the board shows it: Done in either is a closed task, which resumes nobody.
export const canGoOn = (record, land, ...lanes) => !lanes.includes('done') && Boolean(record?.started) && builds(record)
  && Boolean(!record.done || record.handed_back || record.rerun || record.stopped || land);
// Which of a task's two build runs, its main build's and its lander's, is its run now: the lander's while that alone is
// open, else the main build's.
const isOpen = (run) => Boolean(run?.started) && !run.done && builds(run);
export const runNow = (main, lander) => (isOpen(lander) && !isOpen(main) ? lander : main);
// The agent of a built card that is marked to resume, or undefined.
export function markedRun({ agents }) {
  const named = (name) => agents?.find((a) => a.name === name);
  const run = runNow(named('main'), named(LANDER_AGENT));
  return run?.rerun ? run : undefined;
}
// The one whose resume the board is to start, or undefined: none while an ask for Done holds the build (done-ask.mjs).
export function dueRerun(card) {
  const run = markedRun(card);
  return !card.doneAsked && canGoOn(run, null, card.storedLane, card.lane) ? run : undefined;
}
// The build among a card's run records that runs, or that the board is to resume, or undefined.
export const goingBuild = (records) => records.find((r) => r.started && isBuild(r) && (!r.done || r.rerun));

// docs/adr/2026-11-07-1400-a-card-stores-its-lane-and-facts-replace-statuses.md
// When the card's newest build handed back for the orchestrator's check (hand-back-calls.mjs, runs.mjs relaunchLander): that
// record closed with handed_back, and no build is open or started since. Install builds don't count. → the time, or null.
export function handedBackAt(agents) {
  const newest = newestBuild(agents);
  return newest?.done && newest.handed_back ? newest.handed_back : null;
}

// docs/adr/2026-12-10-0530-a-verified-build-left-in-landing-lands-again.md
// When the card's finished build closed though nothing marked it handed back: an In Progress card (item) whose
// newest build closed without the mark, verified or finished with no call since, and no record open but one beside the build, as a builder resumed to
// fix its land and closed with builder done --next leaves it. A PR or pushed branch handed over since it was
// ready to land (handed_over_at) finished the land: it went to review
// ([A land handed to review isn't left in Landing](../docs/adr/2026-12-16-0409-a-land-handed-to-review-isnt-left-in-landing.md)).
// → the close's time, or null.
function landLeftAt(item, agents) {
  if (item.lane !== 'progress') return null;
  const newest = newestBuild(agents);
  if (!newest?.done || newest.handed_back || !readyAt(newest)) return null;
  if (String(item.handed_over_at || '') > readyAt(newest)) return null;
  const open = agents.some((a) => a?.started && !a.done && a.kind !== 'install' && !beside(a));
  return open || agents.some((a) => unverifiedCalls(a).length) ? null : newest.done;
}

// docs/adr/2026-11-06-0102-a-block-past-todo-bumps-a-build-and-holds-a-land.md: a card In Progress is one started with
// none of a PR, a pushed branch or a held Merge, which keep it In Review: a build runs on it, or its build handed back.
// done is whether the built card is in Done.
export const inProgress = (item, records, done) => !hasPR(item) && !item.pushed && !item.merge_ready && !done
  && (Boolean(handedBackAt(records)) || records.some((r) => r?.started && !r.done && builds(r)));

// [Every surface reads the stored land state](../docs/adr/2026-12-20-1900-every-surface-reads-the-stored-land-state.md)
// Whether the card's unfinished land (land-state.mjs) is in the board's hands: no build record of the card is open, and
// it doesn't wait for the owner's Merge, or for the land their tap starts. A build made ready since, as the lander that
// fixed a Merge's land leaves it, is the board's again. records are the card's run records, or its built agents.
export const landRests = (item, records) => Boolean(openLand(item)) && !waitsOnMerge(item, records) && !records.some((r) => r?.started && !r.done && isBuild(r));
const waitsOnMerge = ({ merge_ready: held }, records) => Boolean(held) && [held.at, held.tapped, held.stopped].some((at) => at && !(landRound(records) > String(at)));

// When the card closed, or null while it is open: a reopen stores reopened_at, which its next close takes off
// (cards.mjs placeIn).
/** @param {{closed_at?: string, reopened_at?: string}} item */
export const closedAt = (item) => (item.reopened_at ? null : item.closed_at ?? null);

// When the card last closed, a reopen or not, or '' for one never closed: its stored closed_at, or the owner's newest
// Done tap (tap), which closes it before the board stores the close.
/** @param {{closed_at?: string}} item @param {string} [tap] */
export const lastClosedAt = (item, tap) => [item.closed_at, tap].filter(Boolean).map(String).sort().pop() || '';

// [The board says whether a run's row is still running](../docs/adr/2026-12-22-0700-the-board-says-whether-a-runs-row-is-still-running.md)
// Whether the card's land is under way: its build is being checked, the land runs, its builder is fixing what either hit,
// or its verified build waits its turn.
// A verified build held for the owner's Merge waits on them, and a failed or unpushed land is over. A closed card has none.
export function landUnderWay(item) {
  if (closedAt(item)) return false;
  const state = openLand(item)?.state;
  return ['checking', 'landing', 'fixing'].includes(state) || (state === 'verified' && !item.merge_ready);
}

// [Only the stored land says a task's land is running](../docs/adr/2026-12-31-1745-only-the-stored-land-says-a-tasks-land-is-running.md)
// Whether the card's land itself runs. A build being checked, waiting its turn or being fixed doesn't.
/** @param {{land?: import('./stored.d.ts').Land}} item */
export const isLanding = (item) => openLand(item)?.state === 'landing';

// [Only the board's land pass starts a land](../docs/adr/2026-12-21-2345-only-the-boards-land-pass-starts-a-land.md)
// The two marks that make a record's build ready to land: the session's verification of its calls (verified), and the
// finish of a build with none to verify (finished, ready-land.mjs readyLand).
const READY = ['verified', 'finished'];
/** @param {any} record → when record's build was last made ready to land, or '' */
const readyAt = (record) => READY.map((mark) => String(record?.[mark]?.at ?? '')).sort().at(-1);

// The newest mark on the card's records that made its build ready to land. → {record, mark}, or null for none
export function newestReady(records) {
  const marks = records.flatMap((record) => READY.filter((mark) => record?.[mark]).map((mark) => ({ record, mark })));
  return marks.sort((a, b) => String(a.record[a.mark].at).localeCompare(String(b.record[b.mark].at))).at(-1) ?? null;
}

// Since when a card's closed build (item, its records, its unfinished land) has waited: on its land, or on the
// orchestrator's check, from its hand-off or the end of the board's check of it (hand_back_tests), or null.
export function checkingSince(item, records, land) {
  if (landRests(item, records)) return land.since;
  const handed = handedBackAt(records);
  return handed && [handed, item.hand_back_tests?.at(-1)?.ended ?? ''].map(String).sort().at(-1);
}

// What a land's or a check's one relaunch counts for (land-step.mjs landStep): the hand-off a check is of, else the
// newest time the card's build was made ready to land, or the oldest build's start on a card whose build landed before
// that was kept.
export const landRound = (records, land) => (land?.check?.at || records.map(readyAt).sort().at(-1)
  || records.filter((r) => r?.started && isBuild(r)).map((r) => String(r.started)).sort()[0]) ?? null;

// Whether a finished build of the card waits to land, as its records alone say, which settles what its land is stored
// as (land-moves.mjs settleLand): it is held for the owner's Merge, or it closed, handed back or not, with every call on
// the card verified.
export const waitsToLand = (item, records) => Boolean(item.merge_ready || landLeftAt(item, records)
  || (handedBackAt(records) && newestReady(records) && !records.some((r) => unverifiedCalls(r).length)));
