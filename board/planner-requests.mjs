// The owner's request of a planner kind on a card: a Grill tap (grill-more, on the card or one of its questions) or a
// card's Prototype tap (prototype-request with no question: a question's reads requested instead).
import { inQueue } from './agent-kinds.mjs';

// The event of a request for a planner of each kind.
export const REQUEST_KIND = { grill: 'grill-more', prototype: 'prototype-request' };
export const isRequest = (e, kind) => e.kind === REQUEST_KIND[kind] && !(kind === 'prototype' && e.data?.question);

// Whether the card's request of kind is under way: a planner of that kind runs, or the newest request has no reply, no
// question was posted after it and no planner of that kind that started with or after it has finished; the board
// server opens the planner in the request's own millisecond. runs is every run of the card, its past ones too
// (past-run.mjs): a later build moves a finished planner's record there. covered is the card's mark that another task met
// every request up to its time (covered-requests.mjs).
export function planningOf(kind, events, runs, askedAt, covered) {
  if (runs.some((a) => inQueue(a, kind) && a.started && !a.done)) return true;
  const last = events.filter((e) => isRequest(e, kind)).pop();
  return Boolean(last && !last.reply && !(covered?.at >= String(last.ts)) && !askedAt.some((t) => String(t) > String(last.ts))
    && !runs.some((a) => inQueue(a, kind) && a.done && String(a.started) >= String(last.ts)));
}

// Whether a request of kind under way on built card it has neither a planner running nor a brief, so nobody has taken it.
export const untaken = (it, kind) => Boolean((kind === 'grill' ? it.grilling : it.prototyping)
  && !it.agents.some((a) => a.kind === kind && a.started && !a.done) && !it.briefs.some((b) => b.kind === kind));

// The end of the Next of a wait on the owner's Grill, Prototype or Visual request on card key.
export const orCovered = (key) => `. When another task meets it, end it here with thread ${key} --text "<where it is>" --covered-by <task>`;

// The waits of built card it's Grill and Prototype requests nobody has taken, facts its domain.mjs waitFactsOf.
export const requestWaits = (it, facts) => [
  { kind: 'grill', since: facts.grillAt, next: `Start the grill asked for${orCovered(it.key)}` },
  { kind: 'prototype', since: facts.prototypeAt, next: `Draw the prototype asked for${orCovered(it.key)}` },
].filter((w) => w.since && untaken(it, w.kind));
