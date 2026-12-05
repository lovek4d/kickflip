// docs/adr/2026-12-05-1458-comments-on-a-boards-linear-issues-reach-its-tasks.md
// Linear comments, from the board's side. data/linear-comments.json {heard, replies}: heard, the createdAt of the newest
// comment the hub has read on the board's Linear issues (hub/linear-comments.mjs hearIssueComments), and replies
// {"<reply file name>": {key, issue, posted_at?}}, each orchestrator reply to a woken Linear comment, in the order
// written, for the hub to post on its issue, with posted_at once it has. Its files are written through files.mjs.
import path from 'node:path';
import fs from 'node:fs/promises';
import { editJSON, readJSON } from './files.mjs';

const fileOf = (site) => path.join(site, 'data', 'linear-comments.json');

// → the heard mark, or null before the hub's first read
export const linearHeard = async (site) => (await readJSON(fileOf(site), {})).heard ?? null;
export const markLinearHeard = (site, at) => editJSON(fileOf(site), (all) => { all.heard = at; });

// reply: writeReply's linear, {key, name, issue}.
export const queueLinearReply = (site, { key, name, issue }) => editJSON(fileOf(site), (all) => { all.replies = { ...all.replies, [name]: { key, issue } }; });
// The replies not yet posted, in the order written: [{name, key, issue, text}].
export async function linearOutbox(site) {
  const { replies = {} } = await readJSON(fileOf(site), {});
  return Promise.all(Object.entries(replies).filter(([, r]) => !r.posted_at)
    .map(async ([name, r]) => ({ name, key: r.key, issue: r.issue, text: await fs.readFile(path.join(site, 'data', 'replies', `${name}.md`), 'utf8') })));
}
export const markLinearPosted = (site, name) => editJSON(fileOf(site), (all) => { all.replies[name].posted_at = new Date().toISOString(); });
