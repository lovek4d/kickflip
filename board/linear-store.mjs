// docs/adr/2026-12-05-1458-comments-on-a-boards-linear-issues-reach-its-tasks.md
// Linear comments, from the board's side. data/linear-comments.json {heard, heard_from, heard_ids, replies, mirror}:
// heard, heard_from and heard_ids, the at, from and ids of the hub's cursor (tickets/overlap-cursor.mjs) over the
// comments on the board's Linear issues (tickets/linear-comments.mjs);
// replies {"<reply file name>": {key, issue, posted_at?}}, each orchestrator reply to a woken Linear comment, in the
// order written, for the hub to post on its issue, with posted_at once it has; and mirror {since, at: {<task key>:
// ts}, from: {<task key>: ts}, ids: {<task key>: {<line id>: ts}}}, while Mirror Linear issues is on, when the hub
// first saw it on and each task's cursor over the thread lines it copied
// ([A board can mirror each task's thread on its Linear issue](../docs/adr/2026-12-07-0100-a-board-can-mirror-each-tasks-thread-on-its-linear-issue.md)).
// Its files are written through files.mjs.
import path from 'node:path';
import fs from 'node:fs/promises';
import { editJSON, readJSON } from './files.mjs';

const fileOf = (site) => path.join(site, 'data', 'linear-comments.json');
const read = (site) => readJSON(fileOf(site), {});

// → the heard cursor, or null before the hub's first read
export async function linearHeard(site) {
  const { heard, heard_from: from, heard_ids: ids } = await read(site);
  return heard ? { at: heard, from, ids } : null;
}
/** @param {string} site @param {import('../tickets/overlap-cursor.mjs').Cursor} cursor */
export const markLinearHeard = (site, { at, from, ids }) =>editJSON(fileOf(site), (all) => Object.assign(all, { heard: at, heard_from: from, heard_ids: ids }));

// reply: writeReply's queued for a Linear comment, {key, name, issue}.
export const queueLinearReply = (site, { key, name, issue }) => editJSON(fileOf(site), (all) => { all.replies = { ...all.replies, [name]: { key, issue } }; });
// The replies not yet posted, in the order written: [{name, key, issue, text}].
export async function linearOutbox(site) {
  const { replies = {} } = await read(site);
  return Promise.all(Object.entries(replies).filter(([, r]) => !r.posted_at)
    .map(async ([name, r]) => ({ name, key: r.key, issue: r.issue, text: await fs.readFile(path.join(site, 'data', 'replies', `${name}.md`), 'utf8') })));
}
export const markLinearPosted = (site, name) => editJSON(fileOf(site), (all) => { all.replies[name].posted_at = new Date().toISOString(); });

// → the mirror as stored while it runs, else null
export const linearMirror = async (site) => (await read(site)).mirror ?? null;
// Starts the mirror from at, or, with at null, ends it.
export const markMirrorSince = (site, at) => editJSON(fileOf(site), (all) => { all.mirror = at ? { since: at, at: {} } : undefined; });
// Task key's cursor once its copied lines are on its issue.
export const markMirrored = (site, key, { at, from, ids }) => editJSON(fileOf(site), ({ mirror }) => {
  mirror.at[key] = at;
  mirror.from = { ...mirror.from, [key]: from };
  mirror.ids = { ...mirror.ids, [key]: ids };
});
