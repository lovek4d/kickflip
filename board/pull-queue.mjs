// [The pull takes the ready task readied first, and its label says its place](../docs/adr/2026-12-21-0817-the-pull-takes-the-ready-task-readied-first-and-its-label-says-its-place.md)
// The order the pull takes a board's ready tasks in.

// A task the pull can take: ready and unstarted, nothing blocking it, the owner included, and no owner action on it.
// Ready says the rest: it comes only from staging, and a question, a Grill, Prototype or Visual tap, or a Cancel takes a
// task out of it (docs/adr/2026-12-24-1410-a-message-never-moves-a-staged-or-ready-task.md, docs/adr/2026-11-09-1939-a-block-only-keeps-a-card-from-in-progress.md).
// A refusal on the task stays until a later line (builder pick's) clears it, so the pull doesn't retry a refused start.
// One the orchestrator stalled (item stall) waits on the owner's message.
export const pullableCard =(i) => i.buildable && i.phase === 'ready' && !i.blocked && !i.refusal && !i.stalled;

const BUMPED = 0;
const NORMAL = 1;
const WAITING = 2;
const groupOf = (i) => (!pullableCard(i) ? WAITING : i.bumpedAt ? BUMPED : NORMAL);

// Built items' ready tasks in the pull's order: the bumped ones, the rest, then the ones it can't take now, bumped or
// not, each group by when its tasks were readied (readiedAt), the earliest first.
export const pullQueue = (items) => items.filter((i) => i.kind === 'work' && i.lane === 'todo' && i.phase === 'ready')
  .sort((a, b) => groupOf(a) - groupOf(b) || String(a.readiedAt).localeCompare(String(b.readiedAt)));

// Gives each of those tasks its queuePlace, {n, of}: its place in that order now, and how many ready tasks there are.
export function placeInQueue(items) {
  pullQueue(items).forEach((it, i, queue) => { it.queuePlace = { n: i + 1, of: queue.length }; });
}
