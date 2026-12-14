// docs/adr/2026-12-05-1458-comments-on-a-boards-linear-issues-reach-its-tasks.md
// Linear comments, from the board's side. data/linear-comments.json {heard, replies, posted, mirror}: heard, the
// createdAt of the newest comment the hub has read on the board's Linear issues (tickets/linear-comments.mjs
// hearIssueComments); replies {"<reply file name>": {key, issue, posted_at?}}, each orchestrator reply to a woken Linear
// comment, in the order written, for the hub to post on its issue, with posted_at once it has; posted, the ids of the
// comments the hub posted, and the ticket comments the board posted, that the hub hasn't yet read back, which the
// hearing passes over; and mirror {since, at: {<task key>:
// ts}}, while Mirror Linear issues is on, when the hub first saw it on and the newest thread line it copied per task
// ([A board can mirror each task's thread on its Linear issue](../docs/adr/2026-12-07-0100-a-board-can-mirror-each-tasks-thread-on-its-linear-issue.md)).
// Its files are written through files.mjs.
import path from 'node:path';
import fs from 'node:fs/promises';
import { editJSON, readJSON } from './files.mjs';

const fileOf = (site) => path.join(site, 'data', 'linear-comments.json');
const read = (site) => readJSON(fileOf(site), {});

// → the heard mark, or null before the hub's first read
export const linearHeard = async (site) => (await read(site)).heard ?? null;
export const markLinearHeard = (site, at) => editJSON(fileOf(site), (all) => { all.heard = at; });

// reply: writeReply's queued for a Linear comment, {key, name, issue}.
export const queueLinearReply = (site, { key, name, issue }) => editJSON(fileOf(site), (all) => { all.replies = { ...all.replies, [name]: { key, issue } }; });
// The replies not yet posted, in the order written: [{name, key, issue, text}].
export async function linearOutbox(site) {
  const { replies = {} } = await read(site);
  return Promise.all(Object.entries(replies).filter(([, r]) => !r.posted_at)
    .map(async ([name, r]) => ({ name, key: r.key, issue: r.issue, text: await fs.readFile(path.join(site, 'data', 'replies', `${name}.md`), 'utf8') })));
}
const addPosted = (all, id) => { all.posted = [...(all.posted || []), id]; };
export const markLinearPosted = (site, name, id) => editJSON(fileOf(site), (all) => {
  all.replies[name].posted_at = new Date().toISOString();
  addPosted(all, id);
});
// The board posted comment id on a task's ticket (tickets/tickets.mjs commentTicket).
export const markLinearCommented = (site, id) => editJSON(fileOf(site), (all) => addPosted(all, id));

// The ids of the comments the hub and the board posted and the hub hasn't read back.
export const linearPosted = async (site) => new Set((await read(site)).posted || []);
// Drops id, a posted comment the hearing has read back.
export const markLinearReadBack = (site, id) => editJSON(fileOf(site), (all) => { all.posted = (all.posted || []).filter((p) => p !== id); });

// → {since, at} while the mirror runs, else null
export const linearMirror = async (site) => (await read(site)).mirror ?? null;
// Starts the mirror from at, or, with at null, ends it.
export const markMirrorSince = (site, at) => editJSON(fileOf(site), (all) => { all.mirror = at ? { since: at, at: {} } : undefined; });
// Task key's thread lines up to ts are on its issue, by comment id.
export const markMirrored = (site, key, ts, id) => editJSON(fileOf(site), (all) => {
  all.mirror.at[key] = ts;
  addPosted(all, id);
});
