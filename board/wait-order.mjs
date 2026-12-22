// The order the orchestrator works its waits in.
// docs/adr/2026-11-18-0200-the-orchestrators-waits-run-the-owners-words-then-new-todo-in-progress-in-review.md
// docs/adr/2026-11-06-1700-a-bump-marks-the-priority-through-every-lane.md

// The kinds of wait on words someone wrote on a card: a reply, a Slack message, an answer.
export const WRITTEN = new Set(['reply', 'slack', 'answer']);
// Whether wait w is on the owner's own words: a reply, an answer or a new ask. A Slack message or an ask someone else
// sent carries notOwner (domain.mjs).
const isOwners = (w) => (WRITTEN.has(w.kind) || w.kind === 'intake') && !w.notOwner;
// The rest's groups: someone else's message, a new task someone else asked for, then each lane's waits down Todo, In
// Progress and In Review.
const waitGroup = (w) => WRITTEN.has(w.kind) ? 0 : w.kind === 'intake' ? 1 : { todo: 2, progress: 3, review: 4 }[w.lane] ?? 2;
const bySince = (a, b) => a.since.localeCompare(b.since);
const byBumpedAt = (a, b) => a.bumpedAt.localeCompare(b.bumpedAt);

// The cards idle on the orchestrator in a built board, one entry per wait, in the order to work them: the owner's words,
// the bumped tasks' first, then the oldest; the test runs past their limit (pastLimit, test-limits.mjs pastLimitWaits);
// the bumped tasks' other waits; the rest by waitGroup, oldest first within each group; and last the limbo waits, oldest
// first, so the cards owing nobody anything surface as one batch. Bumped tasks go the earliest bump first. bumpedAt is
// the card's bump, null on an unbumped one.
// → [{key, ref, title, kind, since, picked, next, bumpedAt}]
/** @param {{items: any[]}} built @param {any[]} [pastLimit] @returns {any[]} */
export function orchestratorWaits(built, pastLimit = []) {
  const all = built.items.flatMap((i) => (i.waits || [])
    .map((w) => ({ key: i.key, ref: i.ref, title: i.title, ...w, lane: i.lane, bumpedAt: i.bumpedAt || null })));
  const limbo = all.filter((w) => w.kind === 'limbo').sort(bySince);
  const owners = all.filter(isOwners).sort(bySince);
  const rest = all.filter((w) => w.kind !== 'limbo' && !isOwners(w));
  const bumped = (list) => list.filter((w) => w.bumpedAt).sort(byBumpedAt);
  const unbumped = (list) => list.filter((w) => !w.bumpedAt);
  return [...bumped(owners), ...unbumped(owners), ...pastLimit, ...bumped(rest),
    ...unbumped(rest).sort((a, b) => waitGroup(a) - waitGroup(b) || bySince(a, b)), ...limbo].map(({ lane, notOwner, ...w }) => w);
}
