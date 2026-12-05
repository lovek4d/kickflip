// docs/adr/2026-12-05-1458-comments-on-a-boards-linear-issues-reach-its-tasks.md
// A board whose tickets are in Linear hears the comments on its own issues: the hub's GitHub poll reads, in one query
// per board, the comments on its Linear project's issues since the last one heard, and each on an issue an open task of
// the board holds lands on that task's thread. One naming kickflip (codeword.mjs), by anyone, the owner included, is an
// item-message event, which wakes the orchestrator as the owner's own message does; any other is a thread line via
// Linear under its writer's name, which wakes no one. The orchestrator's reply to a woken comment posts back on its
// issue, signed as its GitHub posts are; its other lines stay on the board.
import { appendEvent } from './boards.mjs';
import { linearWorks, savedClient } from './linear.mjs';
import { githubSignOffLine } from './slack.mjs';
import { namesKickflip } from './codeword.mjs';
import { linearProject, openIssueTasks } from './issue-pull.mjs';
import { appendMessage } from '../board/cards.mjs';
import { linearHeard, linearOutbox, markLinearHeard, markLinearPosted } from '../board/linear-store.mjs';

// A reply's words as they post: its text, then the signature on a line of its own.
const signed = (text) => `${text.trimEnd()}\n${githubSignOffLine()}`;
// Our posts go out as the owner, so the hub hears past them by their signature, the last line.
const ours = (comment, me) => comment.author?.id === me && comment.body.trimEnd().split('\n').at(-1) === githubSignOffLine();

// One poll's hearing on board, while it has an open task on one of its Linear project's issues and Hub's key works.
// Its first read hears nothing and starts from now. Each comment is marked heard once it is in, so a failure part way
// writes none twice. failed takes what couldn't be read or written.
export async function hearIssueComments(board, failed, now = new Date().toISOString()) {
  const project = linearProject(board);
  const tasks = project ? openIssueTasks(board, { source: 'linear', team: project.team }) : [];
  if (!tasks.length || !linearWorks()) return;
  const since = await linearHeard(board.dir);  if (!since) return markLinearHeard(board.dir, now);
  const linear = savedClient();
  const me = linear.saved.viewer?.id;
  let comments;
  try { comments = await linear.issueComments(project.project, { since }); } catch (e) { failed.push(`${board.route}: could not read the comments on its Linear issues (${e.message})`); return; }
  try {
    for (const c of comments) {
      const task = tasks.find((t) => t.ticket === c.issue);
      if (task && !ours(c, me)) {
        const theirs = c.author?.id === me ? null : c.author?.name || 'Linear';
        if (namesKickflip(c.body)) await appendEvent(board, 'item-message', { key: task.key, text: c.body, sendId: `linear:${c.id}`, linear: { ...(theirs ? { by: theirs } : {}), link: c.url, issue: c.issue } });
        else await appendMessage(board.dir, task.key, { text: c.body, who: theirs || 'love', via: 'linear', link: c.url });
      }
      await markLinearHeard(board.dir, c.createdAt);
    }
  } catch (e) { failed.push(`${board.route}: could not write a Linear comment onto its task (${e.message})`); }
}

// One poll's posting on board: each reply the orchestrator wrote to a woken Linear comment, in the order written, as
// a comment on its issue. A failed post stays queued for the next poll, and holds back the replies after it.
export async function sendLinearReplies(board, failed) {
  const replies = await linearOutbox(board.dir);
  if (!replies.length) return;
  if (!linearWorks()) { failed.push(`${board.route}: ${replies.length} Linear ${replies.length === 1 ? 'reply waits' : 'replies wait'} for Hub's Linear key`); return; }
  const linear = savedClient();
  for (const r of replies) {
    try { await linear.commentIssue(r.issue, signed(r.text)); } catch (e) { failed.push(`${board.route}: could not post ${r.key}'s reply on ${r.issue} (${e.message})`); return; }
    await markLinearPosted(board.dir, r.name);
  }
}
