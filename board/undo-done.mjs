// [A tap moves its task at once and pulses until it's saved](../docs/adr/2026-12-26-1130-a-tap-moves-its-task-at-once-and-pulses-until-its-saved.md)
// Taking back the owner's Done (sends.mjs): the task as it was, where Reopen would put it In Review.
import { isDeepStrictEqual } from 'node:util';
import { editItem, editOwner } from './edit-item.mjs';
import { reopenFields } from './reopen-answered.mjs';
import { oweTicketMove, reopenCardTicket } from './task-ticket.mjs';
import { boardSource } from './cards.mjs';

// Which of a stored task's fields differ after a close, each with its value before, null for one it lacked: what
// closed.was keeps. The ticket move a close still owes is no part of the task as it was.
/** @param {Record<string, any>} before @param {Record<string, any>} after */
export const changedFrom = (before, after) => Object.fromEntries([...new Set([...Object.keys(before), ...Object.keys(after)])]
  .filter((field) => !['ticket_retry', 'ticket_unsaid'].includes(field) && !isDeepStrictEqual(before[field], after[field])).map((field) => [field, before[field] ?? null]));

// Puts the task at key, closed by the owner's Done, back as that Done found it: its lane, phase and every field the close
// changed, its questions the close resolved, and its ticket. → false, with nothing changed, for one whose Done kept no
// record of it
/** @param {string} site @param {string} key */
export async function undoDone(site, key) {
  const source = await boardSource(site);
  const closedAt = await editItem(site, key, (item) => {
    const { was, at } = item.lane === 'done' && item.closed || {};
    if (!was) return null;
    for (const [field, value] of Object.entries(was)) if (value === null) delete item[field]; else item[field] = value;
    oweTicketMove(item, source, 'reopen');
    return at;
  });
  if (!closedAt) return false;
  await editOwner(site, (owner) => {
    for (const q of owner.items) if (q.topic === `item:${key}` && String(q.resolved_at ?? '') >= closedAt) reopenFields(q);
  });
  await reopenCardTicket(site, key, {});
  return true;
}
