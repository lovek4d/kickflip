// docs/adr/2026-12-05-1458-comments-on-a-boards-linear-issues-reach-its-tasks.md
// A board whose tickets are in Linear hears the comments on its own issues: the hub's Linear comment poll reads, in one
// query for every board, the comments on their Linear projects' issues since the oldest mark heard, and each on an issue
// an open task of a board holds lands on that task's thread. A person's comment, anyone's, is an item-message event,
// which wakes the orchestrator; an integration's is a thread line via Linear, which wakes no one. The orchestrator's
// reply to a comment naming kickflip (hub/codeword.mjs) posts back on its issue, signed as its GitHub posts are; its
// other lines stay on the board
// ([Every message wakes the orchestrator; only a kickflip message gets LLM words back](../docs/adr/2026-12-08-2304-every-message-wakes-the-orchestrator-and-only-a-kickflip-message-gets-llm-words-back.md)).
// [A board can mirror each task's thread on its Linear issue](../docs/adr/2026-12-07-0100-a-board-can-mirror-each-tasks-thread-on-its-linear-issue.md):
// with Mirror Linear issues on, every comment wakes as a kickflip-named one does, and each open task's new thread
// lines post to its issue, one signed comment per task per poll. The hub passes over the comments it posted, and the
// ticket comments the board posted, by the ids recorded
// ([The poll passes over a ticket comment by the id the board records](../docs/adr/2026-12-14-1040-the-poll-passes-over-a-ticket-comment-by-the-id-the-board-records.md)).
// The owner's own comment on an issue clears each recommended reply waiting on a comment there
// ([A message that wants the owner's answer gets a private recommended reply](../docs/adr/2026-12-08-2330-a-message-that-wants-the-owners-answer-gets-a-private-recommended-reply.md)).
// [Any session subscribes to a Linear project or ticket](../docs/adr/2026-12-09-0130-any-session-subscribes-to-a-linear-project-or-ticket.md):
// the same query hears every subscribed session's tickets and projects, a board and a session each a listener with its
// own writes, and the beat then reads the subscribed projects' new tickets and the subscribed tickets' and projects'
// changes (subscriptions.mjs hearTicketNews).
import { appendEvent } from '../hub/boards.mjs';
import { linearWorks, savedClient } from './linear.mjs';
import { githubSignOffLine } from '../hub/slack.mjs';
import { namesKickflip } from '../hub/codeword.mjs';
import { linearProject, openIssueTasks } from './issue-pull.mjs';
import { appendMessage, threadEntries } from '../board/cards.mjs';
import { clearRecommends } from '../board/recommend.mjs';
import { linearHeard, linearMirror, linearOutbox, linearPosted, markLinearHeard, markLinearPosted, markLinearReadBack, markMirrorSince, markMirrored } from '../board/linear-store.mjs';
import { hearTicketNews, subscriberHearings } from './subscriptions.mjs';
import { recordPost } from '../board/outside-posts.mjs';
import { ticketRef } from '../shared/refs.mjs';

// A post's words: its text, then the signature on a line of its own.
const signed = (text) => `${text.trimEnd()}\n${githubSignOffLine()}`;

// board's open tasks on its Linear project's issues: [{key, ticket}], none for a board not on Linear.
function linearTasks(board) {
  const project = linearProject(board);
  return project ? openIssueTasks(board, { source: 'linear', team: project.team }) : [];
}

// One beat of the hub's Linear comment poll over boards and subscribed sessions, while Hub's key works: hears the
// comments, then the subscribed projects' new tickets and the subscribed tickets' and projects' changes, then posts each board's queued replies and, with Mirror Linear
// issues on, its tasks' new thread lines. failed takes what couldn't be read or written.
export async function pollLinearComments(boards, failed, now = new Date().toISOString()) {
  if (!linearWorks()) {
    for (const board of boards) await sendLinearReplies(board, failed, now);
    return;
  }
  const linear = savedClient();
  const boardHearings = [];
  for (const board of boards) {
    const hearing = await boardHearing(board, linear, now);
    if (hearing) boardHearings.push(hearing);
  }
  await hearComments(linear, [...boardHearings, ...subscriberHearings()], failed);
  await hearTicketNews(linear, failed);
  for (const board of boards) {
    await sendLinearReplies(board, failed, now);
    await mirrorThreads(board, failed, now);
  }
}

// The hearing, in one read for every listener: each {projects, tickets, since, heard(comment), mark(at), failed: what
// a write that threw failed to do} gets each comment created after its since, heard and then marked, so a failure part
// way writes none twice.
async function hearComments(linear, hearings, failed) {
  if (!hearings.length) return;
  const all = (field) => [...new Set(hearings.flatMap((h) => h[field]))];
  let comments;
  try { comments = await linear.issueComments({ projects: all('projects'), tickets: all('tickets') }, { since: hearings.map((h) => h.since).sort()[0] }); }
  catch (e) { failed.push(`could not read the comments on the followed Linear issues (${e.message})`); return; }
  for (const h of hearings) {
    try {
      for (const c of comments.filter((c) => c.createdAt > h.since)) {
        await h.heard(c);
        await h.mark(c.createdAt);
      }
    } catch (e) { failed.push(`${h.failed} (${e.message})`); }
  }
}

// board's listener, while it has an open task on one of its Linear project's issues, else null. A board's first read
// hears nothing and starts from now. A comment on a task's issue lands on the task; one the hub posted is read back.
async function boardHearing(board, linear, now) {
  const tasks = linearTasks(board);
  if (!tasks.length) return null;
  const since = await linearHeard(board.dir);
  if (!since) { await markLinearHeard(board.dir, now); return null; }
  const me = linear.saved.viewer?.id;
  return {
    projects: [linearProject(board).project], tickets: [], since, failed: `${board.route}: could not write a Linear comment onto its task`,
    mark: (at) => markLinearHeard(board.dir, at),
    async heard(c) {
      const task = tasks.find((t) => t.ticket === c.issue);
      // Read after the comments are: the board records a ticket comment from its own process, at any time.
      if ((await linearPosted(board.dir)).has(c.id)) return markLinearReadBack(board.dir, c.id);
      if (!task) return;
      // The owner's own is their word with Mirror Linear issues on or naming kickflip; their other comments carry
      // their name, as anyone's do. An integration's (no author) is a line that wakes no one.
      const mine = c.author?.id === me;
      const theirs = mine && (board.linearMirror || namesKickflip(c.body)) ? null : c.author?.name || 'Linear';
      if (board.linearMirror || c.author) await appendEvent(board, 'item-message', { key: task.key, text: c.body, sendId: `linear:${c.id}`, linear: { ...(theirs ? { by: theirs } : {}), link: c.url, issue: c.issue } });
      else await appendMessage(board.dir, task.key, { text: c.body, who: 'Linear', via: 'linear', link: c.url });
      if (mine) await clearRecommends(board.dir, task.key, { source: 'linear', at: c.createdAt, issue: c.issue });
    },
  };
}

// board's posting: each reply the orchestrator wrote to a woken Linear comment, in the order written, as a comment on
// its issue. Each goes through the one seam for a task's posts (board/outside-posts.mjs recordPost), stamped at now
// once it went, or a red line on its task once it failed. A failed post stays queued for the next poll, and holds back
// the replies after it.
async function sendLinearReplies(board, failed, now) {
  const replies = await linearOutbox(board.dir);
  if (!replies.length) return;
  if (!linearWorks()) { failed.push(`${board.route}: ${replies.length} Linear ${replies.length === 1 ? 'reply waits' : 'replies wait'} for Hub's Linear key`); return; }
  const linear = savedClient();
  for (const r of replies) {
    const post = { key: r.key, source: 'linear', what: 'a reply', ticket: ticketRef(r.issue), reply: r.name };
    let comment;
    try { comment = await linear.postComment(r.issue, signed(r.text)); } catch (e) { await recordPost(board.dir, { ...post, error: e.message }, new Date(now)); return; }
    await markLinearPosted(board.dir, r.name, comment.id);
    await recordPost(board.dir, { ...post, link: comment.url }, new Date(now));
  }
}

// A thread line as the mirror posts it.
const mirrored = (m) => `**${m.who}:** ${m.text}`;
// board's mirror, while Mirror Linear issues is on: each open Linear task's thread lines written since the last poll,
// the ones that came from Linear left out, as one signed comment on its issue. The mirror starts from the first poll
// that sees the setting on, copying nothing written before, and ends when one sees it off. A copy is no thread message,
// so one that goes writes nothing, and one that fails a red line on its task through the seam
// (board/outside-posts.mjs recordPost); it is tried again with the next poll's lines.
async function mirrorThreads(board, failed, now) {
  const mirror = await linearMirror(board.dir);
  if (!board.linearMirror) { if (mirror) await markMirrorSince(board.dir, null); return; }
  if (!mirror) { await markMirrorSince(board.dir, now); return; }
  const linear = savedClient();
  for (const task of linearTasks(board)) {
    const after = [mirror.since, mirror.at[task.key] ?? ''].sort().at(-1);
    let lines;
    try { lines = (await threadEntries(board.dir, task.key)).filter((m) => String(m.ts) > after && m.via !== 'linear' && m.text); }
    catch (e) { failed.push(`${board.route}: could not read ${task.key}'s thread for Linear (${e.message})`); continue; }
    if (!lines.length) continue;
    const post = { key: task.key, source: 'linear', what: "the thread's new lines", ticket: ticketRef(task.ticket) };
    let comment;
    try { comment = await linear.postComment(task.ticket, signed(lines.map(mirrored).join('\n\n'))); }
    catch (e) { await recordPost(board.dir, { ...post, error: e.message }, new Date(now)); continue; }
    await markMirrored(board.dir, task.key, lines.at(-1).ts, comment.id);
    await recordPost(board.dir, { ...post, link: comment.url }, new Date(now));
  }
}
