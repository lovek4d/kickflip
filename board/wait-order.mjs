// The order the orchestrator works its waits in.
// docs/adr/2026-11-18-0200-the-orchestrators-waits-run-the-owners-words-then-new-todo-in-progress-in-review.md
// docs/adr/2026-11-06-1700-a-bump-marks-the-priority-through-every-lane.md

// The kinds of wait on words someone wrote on a card: a reply, a Slack message, an answer.
export const WRITTEN = new Set(['reply', 'slack', 'answer']);
// A wait on someone's words carries from: 'board' for what the owner wrote on the board, 'outside' for a message from
// outside it, whoever wrote it, and 'agent' for a task an agent, a session, a schedule or another board asked for.
// The groups of the waits with neither a message nor a bump: what an agent asked for, then each lane's waits down Todo,
// In Progress and In Review.
const waitGroup = (w) => w.from === 'agent' ? 0 : { todo: 1, progress: 2, review: 3 }[w.lane] ?? 1;
const bySince = (a, b) => a.since.localeCompare(b.since);
const byBumpedAt = (a, b) => a.bumpedAt.localeCompare(b.bumpedAt);

// The cards idle on the orchestrator in a built board, one entry per wait, in the order to work them: the owner's words
// on the board, then the messages from outside it, with the ones no task holds (outside, from domain.mjs eventWaits),
// each group the bumped tasks' first, then the oldest; the test runs past their limit (pastLimit, test-limits.mjs
// pastLimitWaits); the bumped tasks' other waits; the rest by waitGroup, oldest first within each group; and last the
// limbo waits, oldest first, so the cards owing nobody anything surface as one batch. Bumped tasks go the earliest bump
// first. bumpedAt is the card's bump, null on an unbumped one.
// → [{key, ref, title, kind, since, picked, next, bumpedAt}]
/** @param {{items: any[]}} built @param {{pastLimit?: any[], outside?: any[]}} [more] @returns {any[]} */
export function orchestratorWaits(built, { pastLimit = [], outside = [] } = {}) {
  const all = [...outside, ...built.items.flatMap((i) => (i.waits || [])
    .map((w) => ({ key: i.key, ref: i.ref, title: i.title, ...w, lane: i.lane, bumpedAt: i.bumpedAt || null })))];
  const limbo = all.filter((w) => w.kind === 'limbo').sort(bySince);
  const messages = (from) => all.filter((w) => w.from === from).sort(bySince);
  const rest = all.filter((w) => w.kind !== 'limbo' && w.from !== 'board' && w.from !== 'outside');
  const bumped = (list) => list.filter((w) => w.bumpedAt).sort(byBumpedAt);
  const unbumped = (list) => list.filter((w) => !w.bumpedAt);
  const bumpedFirst = (list) => [...bumped(list), ...unbumped(list)];
  return [...bumpedFirst(messages('board')), ...bumpedFirst(messages('outside')), ...pastLimit, ...bumped(rest),
    ...unbumped(rest).sort((a, b) => waitGroup(a) - waitGroup(b) || bySince(a, b)), ...limbo].map(({ lane, from, ...w }) => w);
}
