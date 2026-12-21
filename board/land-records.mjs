// What a card's run records say of its build's hand-back, verification and land. It imports no module that reads or
// writes files: domain.mjs, runs.mjs and the modules of a land read it.
import { hasPR } from '../shared/card-prs.mjs';
import { beside, builds, byLatestRun, HELPER } from './agent-kinds.mjs';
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

// A helper's record never stands for the card's build, however late it ran
// ([One run holds a card at a time](../docs/adr/2026-12-15-2245-one-run-holds-a-card-at-a-time.md)), nor does an install's.
export const isBuild = (record) => builds(record) && record.kind !== 'install' && record.kind !== HELPER;
export const newestBuild = (agents) => agents.filter((a) => a?.started && isBuild(a)).sort(byLatestRun).at(-1);

// docs/adr/2026-11-07-1400-a-card-stores-its-lane-and-facts-replace-statuses.md
// When the card's newest build handed back for the orchestrator's check (hand-back-calls.mjs, runs.mjs relaunchLander): that
// record closed with handed_back, and no build is open or started since. Install builds don't count. → the time, or null.
export function handedBackAt(agents) {
  const newest = newestBuild(agents);
  return newest?.done && newest.handed_back ? newest.handed_back : null;
}

// docs/adr/2026-12-10-0530-a-verified-build-left-in-landing-lands-again.md
// When the card's verified build closed though nothing marked it handed back: an In Progress card (item) whose
// newest build closed without the mark, verified with no call since, and no record open but one beside the build, as a builder resumed to
// fix its land and closed with builder done --next leaves it. A PR or pushed branch handed over since that
// verification (handed_over_at) finished the land: it went to review
// ([A land handed to review isn't left in Landing](../docs/adr/2026-12-16-0409-a-land-handed-to-review-isnt-left-in-landing.md)).
// → the close's time, or null.
function landLeftAt(item, agents) {
  if (item.lane !== 'progress') return null;
  const newest = newestBuild(agents);
  if (!newest?.done || newest.handed_back || !newest.verified) return null;
  if (String(item.handed_over_at || '') > String(newest.verified.at)) return null;
  const open = agents.some((a) => a?.started && !a.done && a.kind !== 'install' && !beside(a));
  return open || agents.some((a) => unverifiedCalls(a).length) ? null : newest.done;
}

// docs/adr/2026-11-06-0102-a-block-past-todo-bumps-a-build-and-holds-a-land.md: a card In Progress is one started with
// none of a PR, a pushed branch or a held Merge, which keep it In Review: a build runs on it, or its build handed back.
// finished is the built card's.
export const inProgress = (item, records, finished) => !hasPR(item) && !item.pushed && !item.merge_ready && !finished
  && (Boolean(handedBackAt(records)) || records.some((r) => r?.started && !r.done && builds(r)));

// [Every surface reads the stored land state](../docs/adr/2026-12-20-1900-every-surface-reads-the-stored-land-state.md)
// Whether the card's unfinished land (land-state.mjs) is in the board's hands: no build record of the card is open, and
// it doesn't wait for the owner's Merge. records are the card's run records, or its built agents.
export const landRests = (item, records) => Boolean(openLand(item)) && !item.merge_ready && !records.some((r) => r?.started && !r.done && isBuild(r));

// What a lander's one relaunch counts for (land-step.mjs landStep): the newest verification on the card's records, or
// the oldest build's start on a card whose build landed with no calls to verify.
export const landRound = (records) => records.map((r) => r?.verified?.at).filter(Boolean).map(String).sort().at(-1)
  ?? records.filter((r) => r?.started && isBuild(r)).map((r) => String(r.started)).sort()[0] ?? null;

// Whether a verified build of the card waits to land, as its records alone say, which settles what its land is stored
// as (land-moves.mjs settleLand): it is held for the owner's Merge, or it closed, handed back or not, with every call on
// the card verified.
export const waitsToLand = (item, records) => Boolean(item.merge_ready || landLeftAt(item, records)
  || (handedBackAt(records) && records.some((r) => r?.verified) && !records.some((r) => unverifiedCalls(r).length)));
