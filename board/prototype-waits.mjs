// docs/adr/2026-11-04-2130-a-prototype-request-waits-for-its-prototype.md
// The prototype requests the board server raises to the session when no prototype agent takes them up.
import { isRequest } from './planner-requests.mjs';

// How long a prototype request may wait with no prototype agent running or due before the board raises it to the session.
export const PROTOTYPE_WAIT = 30 * 60000;
// [A due launch is the board's until it fails, and the failure is stored](../docs/adr/2026-12-24-2345-a-due-launch-is-the-boards-until-it-fails.md)
// Whether a prototype agent runs on the built card, or its launch is the board's: its brief is written, or a hold queued
// it. A launch that fails takes the brief off the card.
const drawnOrDue = (it) => it.plannerQueued || it.briefs.some((b) => b.kind === 'prototype' && b.brief)
  || it.agents.some((a) => a.kind === 'prototype' && a.started && !a.done);

// The prototype requests on a built board's open cards still waiting on their prototype, while no prototype agent runs or
// is due on the card: the card's own request while it is under way, and each of its questions reading requested.
// → [{key, request, question?, since}], since being the request's time.
export function prototypeWaits(built, events) {
  const out = [];
  for (const it of built.items) {
    if (it.lane === 'done' || drawnOrDue(it)) continue;
    const own = it.prototyping && events.filter((e) => e.data?.key === it.key && isRequest(e, 'prototype')).pop();
    if (own) out.push({ key: it.key, request: own.id, since: own.ts });
    for (const q of built.owner.filter((x) => x.topic === `item:${it.key}` && x.state === 'requested' && x.request.kind === 'prototype-request')) out.push({ key: it.key, request: q.request.id, question: q.id, since: q.request.ts });
  }
  return out;
}

// The prototype waits on built due to be raised at now (ms): waiting PROTOTYPE_WAIT, and not raised yet (a
// prototype-overdue event in the event log names its request). → prototypeWaits's entries
export function overduePrototypes(built, log, now) {
  const raised = new Set(log.filter((e) => e.kind === 'prototype-overdue').map((e) => e.data?.request));
  return prototypeWaits(built, log).filter((w) => !raised.has(w.request) && now - Date.parse(w.since) >= PROTOTYPE_WAIT);
}
