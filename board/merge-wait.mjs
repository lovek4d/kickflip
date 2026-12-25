// Whether a card's PRs could merge and what the owner's Merge on it waits for: domain.mjs builds the card's merge
// action from these, and merge-card.mjs refuses a merge on mergeBlockers' reasons.

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// Whether a PR's review lets it merge: approved, or on a card no reviewer is on, GitHub asking for no review or changes.
export const reviewed = (pr, needsApproval) => pr?.reviewDecision === 'APPROVED' || (!needsApproval && !['REVIEW_REQUIRED', 'CHANGES_REQUESTED'].includes(pr?.reviewDecision));

// Why GitHub wouldn't merge the PR now, one short reason each; none means approved, CI green (or none) and the merge
// state CLEAN. checks: {state, pending?, failing?: [name]}. needsApproval false, on a card no reviewer is on, waits on a
// review only while GitHub asks for one or for changes (docs/adr/2026-11-04-2100-a-land-waits-for-your-merge.md).
// board.mjs merge refuses on the same reasons.
export function mergeBlockers(pr, { needsApproval = true } = {}) {
  if (pr?.state !== 'OPEN') return [`PR is ${String(pr?.state || 'unknown').toLowerCase()}`];
  const { state, pending, failing } = pr.checks || {};
  return [
    pr.isDraft && 'it is a draft',
    !reviewed(pr, needsApproval) && `review: ${String(pr.reviewDecision || 'none').toLowerCase().replace(/_/g, ' ')}`,
    state === 'fail' && `failing: ${failing?.length ? failing.join(', ') : 'a check'}`,
    state === 'pending' && `pending: ${pending ? plural(pending, 'check') : 'checks'}`,
    pr.mergeStateStatus !== 'CLEAN' && `merge state: ${String(pr.mergeStateStatus || 'unknown').toLowerCase()}`,
  ].filter(Boolean);
}
const mergeable = (pr, needsApproval) => !mergeBlockers(pr, { needsApproval }).length;

// docs/adr/2026-10-29-1752-auto-merge-is-a-board-setting-off-by-default.md
// Auto merge merges only a card that had its Start (go-ahead.mjs), so any other's Merge is the owner's.
export const mergeOwed = (it, autoMerge) => it.waitsOn === 'merge' && (!autoMerge || !it.goAhead || it.mergeReady) && !it.merging && it.prs.every((p) => ['MERGED', 'CLOSED'].includes(p.state) || mergeable(p, it.reviewers.length > 0));
export const stepsOwed = (it) => it.waitsOn === 'merge' && it.manualSteps.length > 0 && !it.mergeReady && !it.merging;

// docs/adr/2026-12-10-1210-a-refused-merge-tap-offers-merge-anyway-for-the-owners-judgment.md
// The reasons of the card's newest Merge refusal while it offers Merge anyway: it was refused only for the owner's
// judgment, and each open PR's head is one it refused. A push since asks for a plain Merge again. → its words, or null.
export function mergeAnywayOf(thread, views) {
  const refused = thread.filter((m) => m.line === 'merge-refused').sort((a, b) => String(a.ts).localeCompare(String(b.ts))).at(-1);
  const heads = refused?.anyway;
  return heads && views.filter((v) => v.state === 'OPEN').every((v) => heads.includes(v.headRefOid)) ? refused.detail : null;
}
