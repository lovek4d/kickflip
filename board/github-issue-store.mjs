// [GitHub issues join the ticket feed](../docs/adr/2026-12-09-0152-github-issues-join-the-ticket-feed.md)
// GitHub issue comments, from the board's side. data/github-issues.json {heard, replies}: heard, the createdAt of the
// newest comment the hub has read on the board's tasks' GitHub issues (tickets/github-comments.mjs); replies {"<reply
// file name>": {key, issue: owner/repo#n, posted_at?}}, each orchestrator reply to a woken issue comment naming
// kickflip, in the order written, for the hub to post on its issue, with posted_at once it has. The hub passes over
// its own posts by the marker they carry (hub/pr-report.mjs CLAUDE_MARK). Its files are written through files.mjs.
import path from 'node:path';
import fs from 'node:fs/promises';
import { editJSON, readJSON } from './files.mjs';

const fileOf = (site) => path.join(site, 'data', 'github-issues.json');
const read = (site) => readJSON(fileOf(site), {});

// → the heard mark, or null before the hub's first read
export const githubIssuesHeard = async (site) => (await read(site)).heard ?? null;
export const markGithubIssuesHeard = (site, at) => editJSON(fileOf(site), (all) => { all.heard = at; });

// reply: writeReply's queued for a GitHub issue comment, {key, name, issue}.
export const queueGithubIssueReply = (site, { key, name, issue }) => editJSON(fileOf(site), (all) => { all.replies = { ...all.replies, [name]: { key, issue } }; });
// The replies not yet posted, in the order written: [{name, key, issue, text}].
export async function githubIssueOutbox(site) {
  const { replies = {} } = await read(site);
  return Promise.all(Object.entries(replies).filter(([, r]) => !r.posted_at)
    .map(async ([name, r]) => ({ name, key: r.key, issue: r.issue, text: await fs.readFile(path.join(site, 'data', 'replies', `${name}.md`), 'utf8') })));
}
export const markGithubIssuePosted = (site, name) => editJSON(fileOf(site), (all) => { all.replies[name].posted_at = new Date().toISOString(); });
