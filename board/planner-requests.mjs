// The owner's request of a planner kind on a card: a Grill tap (grill-more, on the card or one of its questions) or a
// card's Prototype tap (prototype-request with no question: a question's reads requested instead).
import { inQueue } from './agent-kinds.mjs';

// The event of a request for a planner of each kind.
export const REQUEST_KIND = { grill: 'grill-more', prototype: 'prototype-request' };
export const isRequest = (e, kind) => e.kind === REQUEST_KIND[kind] && !(kind === 'prototype' && e.data?.question);

// Whether the card's request of kind is under way: a planner of that kind runs, or the newest request has no reply, no
// question was posted after it and no planner of that kind that started with or after it has finished; the board
// server opens the planner in the request's own millisecond. runs is every run of the card, its past ones too
// (past-run.mjs): a later build moves a finished planner's record there.
export function planningOf(kind, events, runs, askedAt) {
  if (runs.some((a) => inQueue(a, kind) && a.started && !a.done)) return true;
  const last = events.filter((e) => isRequest(e, kind)).pop();
  return Boolean(last && !last.reply && !askedAt.some((t) => String(t) > String(last.ts))
    && !runs.some((a) => inQueue(a, kind) && a.done && String(a.started) >= String(last.ts)));
}
