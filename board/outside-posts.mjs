// [Every outgoing post of a task goes through one seam](../docs/adr/2026-12-09-0855-every-outgoing-post-of-a-task-goes-through-one-seam.md)
// Every post a task makes outside the board, each sender's once it went or failed: a reply posted to a Slack thread
// (hub/slack-intake.mjs replySends), a reply on a Linear or GitHub issue (tickets/linear-comments.mjs,
// tickets/github-comments.mjs), the Linear mirror's copy of the thread, and `pr comment` (pr-comments.mjs postPR).
// data/outside-posts.json {posted, failing}: posted {"<reply file name>": {source, at, link}}, each reply that went,
// where (domain.mjs OUTSIDE's source), when and its link, which its footer reads (snapshot.mjs withReply); failing
// {"<task key>": {"<post>": at}}, each post whose failure stands, by its post-cleared words, so one post's failure stands
// apart from another's on the same place. Its file is written through files.mjs.
import path from 'node:path';
import { editJSON, readJSON } from './files.mjs';
import { appendStatus } from './cards.mjs';
import { hubText } from './hub-lines.mjs';

const fileOf = (site) => path.join(site, 'data', 'outside-posts.json');

// Records one post of task key: source, OUTSIDE's; what it is ('a reply', "the thread's new lines", 'a PR comment');
// where it went, pr (a ref) or ticket (a ref) on source, else its Slack thread; reply, the reply file's name when it is a
// thread message; then link, once it went, or error, why it failed, and whole, the whole error where the sender has more of it. at: when.
// - Went: a reply is stamped posted {source, at, link}; any other post writes nothing.
// - Failed: the first failure writes one red post-failed line on the task, where and why; a retry while it stands writes
//   nothing; the post that then goes writes one post-cleared line.
/** @param {string} site @param {{key: string, source: string, what: string, ticket?: any, pr?: any, reply?: string, link?: string, error?: any, whole?: string}} post @param {Date} [at] */
export async function recordPost(site, { key, source, what, ticket, pr, reply, link, error, whole }, at = new Date()) {
  const post = { source, what, ticket, pr };
  const id = hubText('post-cleared', post);
  const failed = error !== undefined;
  if (!failed && !reply && !(await readJSON(fileOf(site), {})).failing?.[key]?.[id]) return;
  const stood = await editJSON(fileOf(site), (all) => {
    const standing = { ...all.failing?.[key] };
    const had = Boolean(standing[id]);
    if (failed) standing[id] ??= at.toISOString();
    else delete standing[id];
    all.failing = { ...all.failing, [key]: standing };
    if (!Object.keys(standing).length) delete all.failing[key];
    if (!failed && reply) all.posted = { ...all.posted, [reply]: { source, at: at.toISOString(), link } };
    return had;
  });
  if (failed === stood) return;
  if (failed) await appendStatus(site, key, 'post-failed', { ...post, error: String(error), whole });
  else await appendStatus(site, key, 'post-cleared', post);
}

// Records that a post of recordPost's was given up: one post-dropped line, and its standing failure is over, so the next
// post there writes its own.
/** @param {string} site @param {{key: string, source: string, what: string, ticket?: any, pr?: any, error: any}} post */
export async function recordDropped(site, { key, source, what, ticket, pr, error }) {
  const post = { source, what, ticket, pr };
  const id = hubText('post-cleared', post);
  await editJSON(fileOf(site), (all) => {
    delete all.failing?.[key]?.[id];
    if (all.failing?.[key] && !Object.keys(all.failing[key]).length) delete all.failing[key];
  });
  await appendStatus(site, key, 'post-dropped', { ...post, error: String(error) });
}

// The posted stamps of the replies that went, by reply file name.
export const postedStamps = async (site) => (await readJSON(fileOf(site), {})).posted || {};
