// Whether a card's PRs could merge and what the owner's Merge on it waits for: domain.mjs builds the card's merge
// action from these, and merge-card.mjs refuses a merge on mergeBlockers' reasons.
import { inTurn } from '../shared/card-prs.mjs';
import { saying } from '../shared/refs.mjs';
import { blockSaid } from './block-words.mjs';
import { awaitsCheck } from './land-records.mjs';
import { OWNER_WORDS } from './next-words.mjs';

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// Whether a PR's review lets it merge: approved, or on a card no reviewer is on, GitHub asking for no review or changes.
export const reviewed = (pr, needsApproval) => pr?.reviewDecision === 'APPROVED' || (!needsApproval && !['REVIEW_REQUIRED', 'CHANGES_REQUESTED'].includes(pr?.reviewDecision));

// What keeps GitHub from merging the open PR now, in order: {on: 'draft'}, {on: 'review', is}, {on: 'failing', names},
// {on: 'pending', count} and {on: 'merge', is: the merge state}. None means approved, CI green (or none) and the merge
// state CLEAN. checks: {state, pending?, failing?: [name]}, the hub's summary naming the failed ones in failing beside
// it. needsApproval false, on a card no reviewer is on, waits on a review only while GitHub asks for one or for changes
// (docs/adr/2026-11-04-2100-a-land-waits-for-your-merge.md).
function blockersOf(pr, needsApproval) {
  const { state, pending, failing } = pr.checks || {};
  return [
    pr.isDraft && { on: 'draft' },
    !reviewed(pr, needsApproval) && { on: 'review', is: pr.reviewDecision || 'NONE' },
    state === 'fail' && { on: 'failing', names: failing ?? pr.failing ?? [] },
    state === 'pending' && { on: 'pending', count: pending || 0 },
    pr.mergeStateStatus !== 'CLEAN' && { on: 'merge', is: pr.mergeStateStatus || 'UNKNOWN' },
  ].filter(Boolean);
}

// Why GitHub wouldn't merge the PR now, one short reason each, in the words board.mjs merge and a Merge tap refuse with.
const REFUSED_FOR = {
  draft: () => 'it is a draft',
  review: ({ is }) => `review: ${is.toLowerCase().replace(/_/g, ' ')}`,
  failing: ({ names }) => `failing: ${names.length ? names.join(', ') : 'a check'}`,
  pending: ({ count }) => `pending: ${count ? plural(count, 'check') : 'checks'}`,
  merge: ({ is }) => `merge state: ${is.toLowerCase()}`,
};
export function mergeBlockers(pr, { needsApproval = true } = {}) {
  if (pr?.state !== 'OPEN') return [`PR is ${String(pr?.state || 'unknown').toLowerCase()}`];
  return blockersOf(pr, needsApproval).map((b) => REFUSED_FOR[b.on](b));
}
const mergeable = (pr, needsApproval) => !mergeBlockers(pr, { needsApproval }).length;

// docs/adr/2026-10-29-1752-auto-merge-is-a-board-setting-off-by-default.md
// Auto merge merges only a card that had its Start (go-ahead.mjs) and whose last reviewer wasn't removed (review.mjs
// reviewersOn), so any other's Merge is the owner's.
const heldForOwner = (it, autoMerge) => autoMerge && it.goAhead && it.lastReviewerOff;
// What the card's Next calls the Merge it owes, with why Auto merge leaves it where a removed reviewer is the cause.
export const mergeWords = (it, autoMerge) => (heldForOwner(it, autoMerge) ? `${OWNER_WORDS.merge} · last reviewer removed` : OWNER_WORDS.merge);
// A stack owes it for its lowest open PR (shared/card-prs.mjs inTurn), and none while an earlier tap covers the rest.
export const mergeOwed = (it, autoMerge) => it.waitsOn === 'merge' && (!autoMerge || !it.goAhead || it.lastReviewerOff || it.mergeReady) && !it.merging && !it.prs.some((p) => p.stacked?.tapped)
  && inTurn(it.prs).every((p) => ['MERGED', 'CLOSED'].includes(p.state) || mergeable(p, it.reviewers.length > 0));
export const stepsOwed = (it) => it.waitsOn === 'merge' && it.manualSteps.length > 0 && !it.mergeReady && !it.merging;

// docs/adr/2026-12-10-1210-a-refused-merge-tap-offers-merge-anyway-for-the-owners-judgment.md
// The reasons of the card's newest Merge refusal while it offers Merge anyway: it was refused only for the owner's
// judgment, and each open PR's head is one it refused. A push since asks for a plain Merge again. → its words, or null.
export function mergeAnywayOf(thread, views) {
  const refused = thread.filter((m) => m.line === 'merge-refused').sort((a, b) => String(a.ts).localeCompare(String(b.ts))).at(-1);
  const heads = refused?.anyway;
  return heads && views.filter((v) => v.state === 'OPEN').every((v) => heads.includes(v.headRefOid)) ? refused.detail : null;
}

// [One button says Ready on a draft, and Merge after](../docs/adr/2026-12-26-0530-one-button-says-ready-on-a-draft-and-merge-after.md)
const STILL_CHECKING = 'GitHub is still checking';
// The merge states with a cause of their own, shown beside any other wait. The rest only repeat one, so they show alone.
const MERGE_STATES = { DIRTY: (base) => `Has conflicts with ${base}`, BEHIND: (base) => `Is behind ${base}` };
const MERGE_STATES_ALONE = { UNKNOWN: () => STILL_CHECKING, UNSTABLE: () => 'A check hasn’t passed' };
// What an open PR's Merge waits for, as the owner reads it, or '' when GitHub would merge it now.
function waitWords(pr, needsApproval) {
  if (pr.state !== 'OPEN') return STILL_CHECKING;
  /** @type {Record<string, any>} */
  const by = Object.fromEntries(blockersOf(pr, needsApproval).map((b) => [b.on, b]));
  const base = pr.baseRefName || 'its base branch';
  const changes = by.review?.is === 'CHANGES_REQUESTED';
  const waits = [by.review && !changes && 'a review', by.pending && (by.pending.count ? plural(by.pending.count, 'check') : 'checks')].filter(Boolean);
  const names = by.failing?.names ?? [];
  const said = [
    waits.length && `Waiting for ${waits.join(' and ')}`,
    changes && 'A reviewer asked for changes',
    by.failing && `${names.length > 1 ? `${names.length} checks` : 'A check'} failed${names.length ? `: ${names.join(', ')}` : ''}`,
    by.merge && MERGE_STATES[by.merge.is]?.(base),
  ].filter(Boolean);
  if (!said.length && by.merge) return (MERGE_STATES_ALONE[by.merge.is] ?? ((on) => `GitHub’s rules for ${on} hold it back`))(base);
  return said.join(' · ');
}

const ENDED = ['MERGED', 'CLOSED'];
const MERGE_BLOCKED_NEXT = 'Merges once unblocked';
// Sets mergeWait on the built card it: why its Ready or Merge can't be tapped now, or null when it can be, or when the
// card has neither. A draft waits only on a block. A blocked card's owed Merge is no Action needed
// (docs/adr/2026-11-06-0102-a-block-past-todo-bumps-a-build-and-holds-a-land.md).
export function placeMergeWait(it) {
  const owed = it.action?.kind === 'merge';
  const open = it.lane === 'done' ? [] : inTurn(it.prs ?? []).filter((p) => !ENDED.includes(p.state));
  it.mergeWait = null;
  if (it.merging || !(owed || open.some((p) => p.state === 'OPEN'))) return;
  if (it.blocked) {
    it.mergeWait = saying(blockSaid(it), (by) => `Blocked ${by}`);
    if (owed) Object.assign(it, { action: null, next: MERGE_BLOCKED_NEXT });
    return;
  }
  if (open.some((p) => p.isDraft)) return;
  if (it.waitsOn === 'builder') it.mergeWait = 'Waiting for its builder';
  else if (awaitsCheck(it)) it.mergeWait = 'Waiting for the orchestrator’s check';
  else {
    const waits = open.map((p) => ({ name: `${p.repo.split('/')[1]}#${p.number}`, words: waitWords(p, it.reviewers.length > 0) })).filter((w) => w.words);
    it.mergeWait = waits.map((w) => (it.prs.length > 1 ? `${w.name}: ${w.words}` : w.words)).join(' · ') || null;
  }
}
