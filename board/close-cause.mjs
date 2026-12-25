// [Every close goes through one place, which stores why](../docs/adr/2026-12-25-2330-every-close-goes-through-one-place-which-stores-why.md)
// Why a task closed, item.closed {by, at}, by one of CLOSES. cards.mjs placeIn moves no task to Done without one, and
// takes it off one that leaves Done. close.mjs closeCard is what closes a task.

// What may close a task:
// - tap, the owner's Done; land, its build on the board's branch; merge, its PRs or its pushed branch merged;
// - check, its owner step's check passed; step, the step a landed task waited on was taken off;
// - issue, its issue closed upstream before any build started;
// - switch, split and replaced, the orchestrator's own close, its split into parts and another task doing its work, each
//   only while the owner's Auto close is on;
// - earlier, a task closed before the board stored this.
// takesQuestions: it resolves the task's open questions, where any other close refuses. endsStep: it ends what still holds
// a landed task In Review, so it takes the place of the cause the land stored. onSwitch: it asks for Auto close.
/** @type {Record<string, {takesQuestions?: boolean, endsStep?: boolean, onSwitch?: boolean}>} */
export const CLOSES = {
  tap: { takesQuestions: true, endsStep: true },
  land: {},
  merge: { takesQuestions: true },
  check: { takesQuestions: true, endsStep: true },
  step: { endsStep: true },
  issue: { takesQuestions: true },
  switch: { onSwitch: true },
  split: { onSwitch: true },
  replaced: { onSwitch: true },
  earlier: {},
};

/** @typedef {import('./stored.d.ts').Item} Item */

// What the cause named by means; a close with none, or one the list lacks, is refused.
/** @param {string | undefined} by */
export function causeOf(by) {
  if (by === undefined || !Object.hasOwn(CLOSES, by)) throw new Error(by === undefined ? 'a close names what closes the task' : `"${by}" is nothing that closes a task`);
  return CLOSES[by];
}

/** @param {Pick<Item, 'closed'>} item @param {string | undefined} by one of CLOSES @param {string} [at] */
export function storeClose(item, by, at = new Date().toISOString()) {
  causeOf(by);
  item.closed = { by: /** @type {string} */ (by), at };
}

// Whether the owner's own Done closed item, which only their Reopen takes back
// ([A Next set on a landed task holds it In Review](../docs/adr/2026-12-05-1444-a-next-set-on-a-landed-task-holds-it-in-review.md)).
/** @param {Pick<Item, 'closed'>} item */
export const closedByOwner = (item) => item.closed?.by === 'tap';

// Whether every PR of the task that merged had merged before the task was last given one: merges that are no work of the
// task's, so they don't close it. merged is [{at?}], at each merge's time.
/** @param {{handed_over_at?: string}} item @param {{at?: string | null}[]} merged */
export const mergedBefore = (item, merged) => Boolean(item.handed_over_at) && merged.length > 0
  && merged.every(({ at }) => Boolean(at) && Date.parse(String(at)) < Date.parse(String(item.handed_over_at)));
