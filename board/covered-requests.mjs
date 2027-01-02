// [A request met on another task ends by the orchestrator's word](../docs/adr/2027-01-01-2217-a-request-met-on-another-task-ends-by-the-orchestrators-word.md)
// The owner's Grill, Prototype and Visual requests on one task that another task meets: --covered-by on the
// orchestrator's message there ends them and links the two tasks. The task stores covered {by, at}, which ends every
// request made up to at, and one made since is open as any is.
import { actorNow } from './actor.mjs';
import { cardName, relatedKeys, replyFirst, setItem } from './cards.mjs';
import { fail } from './checks.mjs';
import { endDropped } from './dropped-requests.mjs';
import { editItem } from './edit-item.mjs';
import { untaken } from './planner-requests.mjs';
import { builtCards } from './snapshot.mjs';
import { linkedWith } from './task-links.mjs';

const KINDS = ['grill', 'prototype'];
const ends = (b) => b.tap && !b.brief && KINDS.includes(b.kind);

// Checks that --covered-by other can end the requests open on card key, before the message is posted.
// → {by: other's key, at}, for endCovered
/** @param {string} site @param {string | undefined} key @param {string} other */
export async function coverOf(site, key, other) {
  const at = new Date().toISOString();
  if (actorNow().role !== 'orchestrator') fail("--covered-by is the orchestrator's: it ends the owner's request on the task");
  if (!key?.includes('/')) fail('--covered-by ends the requests on a task: name one, <file>/<id>, or an event on one');
  const named = await relatedKeys(site, key, other, '--covered-by');
  if (named.length !== 1) fail('--covered-by takes one task, the one that meets the request');
  const [by] = named;
  const card = (await builtCards(site)).get(key);
  if (!card || card.lane === 'done' || !(card.briefs.some(ends) || card.visualRequests.length || KINDS.some((kind) => untaken(card, kind)))) {
    fail(`${await cardName(site, key)} has no open Grill, Prototype or Visual request for --covered-by to end`);
  }
  if (!(await linkedWith(site, key)).has(by)) await replyFirst(site, [by]);
  return { by, at };
}

// Ends the requests open on card key that covered answers, and links the two tasks. A question one was tapped on reads
// open again. → the line that says so
/** @param {string} site @param {string} key @param {{by: string, at: string}} covered */
export async function endCovered(site, key, covered) {
  const dropped = await editItem(site, key, (item) => {
    item.covered = covered;
    const visuals = (item.visual_requests ?? []).filter((r) => r.at > covered.at);
    if (visuals.length) item.visual_requests = visuals; else delete item.visual_requests;
    const off = (item.briefs ?? []).filter((b) => ends(b) && b.at <= covered.at);
    const briefs = (item.briefs ?? []).filter((b) => !off.includes(b));
    if (briefs.length) item.briefs = briefs; else delete item.briefs;
    return off;
  });
  await endDropped(site, key, dropped, 'covered');
  if (!(await linkedWith(site, key)).has(covered.by)) await setItem(site, key, { relate: covered.by });
  return `the owner's request on ${await cardName(site, key)} ends: ${await cardName(site, covered.by)} meets it, and the two are linked`;
}
