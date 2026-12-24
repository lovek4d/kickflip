// [The owner's acts remind in a minute, the rest in ten](../docs/adr/2026-12-24-1322-the-owners-acts-remind-in-a-minute-the-rest-in-ten.md)
// Whose a card's wait is now: the orchestrator's, or another's while a block, a hold the board lifts by itself or an
// agent has it. The one place that decides it, for every wait a built card opens (domain.mjs orchestratorWaitsOf).
import { plans } from './agent-kinds.mjs';
import { PR_COMMENT } from './pr-waits.mjs';
import { waitKind } from './wait-kinds.mjs';
import { WRITTEN } from './wait-order.mjs';

const latest = (...times) => times.filter(Boolean).map(String).sort().pop();
const holds = (kind, hand) => Boolean(waitKind(kind).holds?.includes(hand));

// Whether someone waits on the orchestrator's answer: words written on the card, or a tap of the owner's, which nothing
// on the card holds. A brief is one where a tap asked for it (tap, the brief's own).
const askedFor = ({ kind, tap = true }) => WRITTEN.has(kind) || kind === PR_COMMENT || (Boolean(waitKind(kind).request) && tap);

// Whether a block keeps wait {kind, since} off card it's list: one its row says any block holds, and any other the
// orchestrator left on purpose, with a --blocked-until set once the wait was open (blockedUntilSetAt).
export const blockKeeps = (it, wait) => it.blocked && !askedFor(wait)
  && (holds(wait.kind, 'block') || Boolean(it.blockedUntil && it.blockedUntilSetAt > String(wait.since)));

// The card wait as the list holds it: wait {kind, since, next, picked?, owed?, tap?} of built card it, with its facts
// (domain.mjs waitFactsOf). Its owed is since when the orchestrator owes it, or null while another has it:
// - an open answer to someone is owed from its since, whoever has the card;
// - a wait that says itself whose it is, as a land's does (land-step.mjs landWait), is another's while it says so;
// - so is any wait while the task's build is paused, or its row's hand has it. restartHeld: a hold keeps the board from
//   starting the build again (launch-holds.mjs heldRestarts), which held marks. A build sent back (rerun) is the
//   resuming wait's to speak for, and a blocker closed without landing asks whatever the board starts;
// - else it is owed from the latest of its since and what last had it: a pause, a block, a planner.
// request: the owner did it and has no answer yet. Words are open until answered; a tap, until the orchestrator writes.
// picked is its pickup, once owed: the orchestrator's first write (facts.writes) or handover (workingSince) from then on.
/** @returns {any} */
export function cardWait(it, facts, wait, { restartHeld = false, workingSince = null } = {}) {
  const { kind } = wait;
  const since = holds(kind, 'block') ? latest(wait.since, facts.unblockedAt) : String(wait.since);
  const asked = askedFor(wait);
  const restarts = holds(kind, 'restart') && !(kind === 'unblocked' && facts.unblockCheck);
  const held = restartHeld && restarts;
  const planners = holds(kind, 'planner') ? it.agents.filter((a) => plans(a) && a.started) : [];
  const elsewhere = held || it.builder?.held || it.builder?.pause?.paused || planners.some((a) => !a.done)
    || (restarts && kind !== 'resuming' && it.agents.some((a) => a.name === 'main' && a.rerun)) || (kind === 'unowned' && it.stuckSince);
  const owed = 'owed' in wait ? wait.owed : asked ? since : elsewhere ? null
    : latest(since, facts.resumedAt, facts.blockEndedAt, ...planners.map((a) => a.done));
  const from = owed ?? since;
  const picked = 'picked' in wait ? wait.picked
    : [facts.writes.find((t) => t > from), workingSince].filter((t) => t && String(t) >= from).map(String).sort()[0] || null;
  const request = asked && kind !== PR_COMMENT && (WRITTEN.has(kind) || !facts.writes.some((t) => t > since));
  const { tap: _, ...said } = wait;
  return { ...said, since, owed, picked, ...(held ? { held } : {}), ...(request ? { request } : {}) };
}
