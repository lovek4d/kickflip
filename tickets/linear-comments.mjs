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
// lines post to its issue, one signed comment per task per poll. While Pull in issues is Assigned the mirror covers only
// the owner's issues, and any other is as with it off (board/linear-store.mjs mirrorCovers,
// [On Assigned, the mirror posts only to the owner's issues](../docs/adr/2026-12-25-0739-on-assigned-the-mirror-posts-only-to-the-owners-issues.md)).
// Every listener passes over each comment any kickflip process posted, which the Linear client's read marks ours
// ([One hub-wide record of our own posts](../docs/adr/2026-12-14-1406-one-hub-wide-record-of-our-own-posts.md)).
// The owner's own comment on an issue clears each recommended reply waiting on a comment there
// ([A message that wants the owner's answer gets a private recommended reply](../docs/adr/2026-12-08-2330-a-message-that-wants-the-owners-answer-gets-a-private-recommended-reply.md)).
// [!kf start and !kf done on a Linear issue are the owner's taps](../docs/adr/2026-12-25-1521-kf-start-and-kf-done-on-a-linear-issue-are-the-owners-taps.md):
// the owner's comment beginning with either is their tap on the task, a Done task's included, mirror or not, and the
// comment that leaves a task waiting on that tap ends with the command.
// [Any session subscribes to a Linear project or ticket](../docs/adr/2026-12-09-0130-any-session-subscribes-to-a-linear-project-or-ticket.md):
// the same query hears every subscribed session's tickets and projects, a board and a session each a listener with its
// own writes, and the beat then reads the subscribed projects' new tickets and the subscribed tickets' and projects'
// changes (subscriptions.mjs hearTicketNews).
import { createHash } from 'node:crypto';
import { appendEvent, eachBoard } from '../hub/boards.mjs';
import { passed, readAfter, unread } from './overlap-cursor.mjs';
import { linearWorks, savedClient } from './linear.mjs';
import { githubSignOffLine, withSignature } from '../hub/slack.mjs';
import { kfCommand, namesKickflip } from '../hub/codeword.mjs';
import { issueTasks, linearProject } from './issue-pull.mjs';
import { appendMessage, threadsEntries } from '../board/cards.mjs';
import { BUILDER_ASK, builderTalkWords } from '../board/domain.mjs';
import { clearRecommends } from '../board/recommend.mjs';
import { ticketPlace } from '../board/lane-of.mjs';
import { LINEAR_COMMAND, commandOffer } from '../board/linear-command.mjs';
import { endMirror, linearAnswered, linearHeard, linearMirror, linearOffered, linearOutbox, markLinearHeard, markLinearPosted, markMirrored, markOffered, mirrorCovers, queueLinearAnswer, settleMirror } from '../board/linear-store.mjs';
import { hearTicketNews, subscriberHearings } from './subscriptions.mjs';
import { followTickets } from './ticket-phase.mjs';
import { recordPost } from '../board/outside-posts.mjs';
import { ticketRef } from '../shared/refs.mjs';

const signed = (text) => withSignature(text, githubSignOffLine());

// board's tasks on its Linear project's issues, and the open ones: [{key, ticket, item}], none for a board not on Linear.
function projectTasks(board) {
  const project = linearProject(board);
  return project ? issueTasks(board, { source: 'linear', team: project.team }) : [];
}
const linearTasks = (board) => projectTasks(board).filter(({ item }) => item.lane !== 'done');

// Whether whose an issue is decides if board's mirror covers it.
const mirrorsMine = (board) => board.linearMirror && board.pullIssues === 'assigned';
const covers = (board, key) => mirrorCovers(board.dir, { linear_mirror: board.linearMirror, pull_issues: board.pullIssues }, key);

// The beat's one read of the issues the boards' tasks are on: each a task in Todo holds, for followTickets, and every one
// of a board whose mirror covers only the owner's. → linear.mjs issueStates' Map, or null when it couldn't be read
async function readIssues(linear, followed, failed) {
  const tickets = followed.flatMap(({ board, tasks }) => tasks.filter((task) => mirrorsMine(board) || ticketPlace(task.item)).map((task) => task.ticket));
  try { return await linear.issueStates([...new Set(tickets)]); }
  catch (e) { failed.push(`could not read the states and assignees of the boards' Linear tickets (${e.message})`); return null; }
}

// Starts or ends board's mirror by its setting, and settles which of tasks' issues it covers. issues: readIssues'; me: the
// owner, the Linear key's user. An issue Linear no longer has is nobody's.
async function settleBoardMirror(board, tasks, issues, me, now) {
  if (!board.linearMirror) { if (await linearMirror(board.dir)) await endMirror(board.dir); return; }
  const isMine = (ticket) => Boolean(me) && issues.get(ticket)?.assignee === me;
  await settleMirror(board.dir, mirrorsMine(board) ? Object.fromEntries(tasks.map((t) => [t.key, isMine(t.ticket)])) : null, now);
}

// One beat of the hub's Linear comment poll over boards and subscribed sessions, while Hub's key works: reads the boards'
// issues and settles which each mirror covers, hears the comments, then the subscribed projects' new tickets and the
// subscribed tickets' and projects' changes, brings each board's tasks and their tickets together between Backlog and
// Todo (ticket-phase.mjs), then posts each board's queued replies and, with Mirror Linear issues on, its tasks' new
// thread lines. A board whose mirror can't be settled, its issues' assignees unread, neither hears nor mirrors on this
// beat: its marks stay put, and the next beat takes both. failed takes what couldn't be read or written.
export async function pollLinearComments(boards, failed, now = new Date().toISOString()) {
  if (!linearWorks()) {
    await eachBoard(boards, failed, (board) => sendLinearReplies(board, failed, now));
    return;
  }
  const linear = savedClient();
  const followed = boards.map((board) => ({ board, tasks: linearTasks(board) }));
  const issues = await readIssues(linear, followed, failed);
  const settled = new Set();
  const boardHearings = [];
  await eachBoard(boards, failed, async (board) => {
    if (mirrorsMine(board) && !issues) return;
    await settleBoardMirror(board, linearTasks(board), issues, linear.saved.viewer?.id, now);
    settled.add(board);
    const hearing = await boardHearing(board, linear, now);
    if (hearing) boardHearings.push(hearing);
  });
  await hearComments(linear, [...boardHearings, ...subscriberHearings()], failed);
  await hearTicketNews(linear, failed);
  if (issues) await followTickets(issues, followed, failed);
  await eachBoard(boards, failed, async (board) => {
    await sendLinearReplies(board, failed, now);
    if (settled.has(board)) await mirrorThreads(board, failed, now);
  });
}

// The hearing, in one read for every listener: each {projects, tickets, cursor, heard(comment), mark(cursor), failed:
// what a write that threw failed to do} gets each comment its cursor hasn't taken (overlap-cursor.mjs), heard and then
// marked, so a failure part way writes none twice.
async function hearComments(linear, hearings, failed) {
  if (!hearings.length) return;
  const all = (field) => [...new Set(hearings.flatMap((h) => h[field]))];
  let comments;
  try { comments = await linear.issueComments({ projects: all('projects'), tickets: all('tickets') }, { since: hearings.map((h) => readAfter(h.cursor)).sort()[0] }); }
  catch (e) { failed.push(`could not read the comments on the followed Linear issues (${e.message})`); return; }
  for (const h of hearings) {
    try {
      let { cursor } = h;
      for (const c of comments.filter((c) => unread(h.cursor, c.id, c.createdAt))) {
        await h.heard(c);
        cursor = passed(cursor, [[c.id, c.createdAt]]);
        await h.mark(cursor);
      }
    } catch (e) { failed.push(`${h.failed} (${e.message})`); }
  }
}

// board's listener, while it has an open task on one of its Linear project's issues, else null. A board's first read
// hears nothing and starts from now. A comment on a task's issue lands on the task; one of ours is passed over.
async function boardHearing(board, linear, now) {
  const tasks = linearTasks(board);
  if (!tasks.length) return null;
  const cursor = await linearHeard(board.dir);
  if (!cursor) { await markLinearHeard(board.dir, { at: now }); return null; }
  const me = linear.saved.viewer?.id;
  return {
    projects: [linearProject(board).project], tickets: [], cursor, failed: `${board.route}: could not write a Linear comment onto its task`,
    mark: (next) => markLinearHeard(board.dir, next),
    async heard(c) {
      if (c.ours) return;
      // The owner's own is their word on an issue the mirror covers or naming kickflip; their other comments carry
      // their name, as anyone's do. An integration's (no author) is a line that wakes no one, but where the mirror covers.
      const mine = Boolean(me) && c.author?.id === me;
      const command = mine ? kfCommand(c.body) : null;
      const task = [...tasks, ...(command ? projectTasks(board) : [])].find((t) => t.ticket === c.issue);
      if (!task) return;
      if (command) {
        await obey(board, task, c, command);
        await clearRecommends(board.dir, task.key, { source: 'linear', at: c.createdAt, issue: c.issue });
        return;
      }
      const covered = await covers(board, task.key);
      const theirs = mine && (covered || namesKickflip(c.body)) ? null : c.author?.name || 'Linear';
      if (covered || c.author) await appendEvent(board, 'item-message', { key: task.key, text: c.body, sendId: `linear:${c.id}`, linear: { ...(theirs ? { by: theirs } : {}), link: c.url, issue: c.issue } });
      else await appendMessage(board.dir, task.key, { text: c.body, who: 'Linear', via: 'linear', bot: true, link: c.url });
      if (mine) await clearRecommends(board.dir, task.key, { source: 'linear', at: c.createdAt, issue: c.issue });
    },
  };
}

// The owner's !kf start or !kf done in comment c on task's issue: board's server runs it as the button's tap, and what came
// of it is queued as the board's answer on the issue. A comment answered already is passed over. Throws while the server
// can't be asked, so the comment is heard again on the next poll.
const COMMAND_DONE = { start: 'Started', done: 'Done' };
async function obey(board, task, c, { command }) {
  const name = `linear:${c.id}`;
  if (await linearAnswered(board.dir, name)) return;
  const r = await fetch(`http://127.0.0.1:${board.port}/_claude/events?board=0`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-kickflip-board': encodeURIComponent(board.dir) },
    body: JSON.stringify({ kind: LINEAR_COMMAND, key: task.key, comment: c.id, at: c.createdAt }), signal: AbortSignal.timeout(30_000),
  });
  if (!r.ok) throw new Error(`/${board.route} answered ${r.status} to !kf ${command} on ${c.issue}: ${(await r.text()).slice(0, 300)}`);
  const { refused } = await r.json();
  await queueLinearAnswer(board.dir, { key: task.key, name, issue: c.issue, text: refused ?? COMMAND_DONE[command] });
}

// The words of a comment on task key's issue, ending with the command the task waits for when this is the first comment
// since it was marked as waiting, on an issue assigned to the owner (board/linear-command.mjs commandOffer).
// → {text, at: the ask it offers the command for, if it does}
async function withOffer(board, key, issue, text, linear) {
  const offer = await commandOffer(board.dir, key);
  if (!offer || await linearOffered(board.dir, key) === offer.at) return { text };
  const me = linear.saved.viewer?.id;
  if (!me || (await linear.issueStates([issue])).get(issue)?.assignee !== me) return { text };
  return { text: `${text.trimEnd()}\n\n${offer.line}`, at: offer.at };
}

// board's posting: each reply the orchestrator wrote to a woken Linear comment, and each answer to a command, in the
// order written, as a comment on its issue, a task's last one with the command it waits for (withOffer). Each goes
// through the one seam for a task's posts (board/outside-posts.mjs recordPost), stamped at now once it went, or a red
// line on its task once it failed. A failed post stays queued for the next poll, and holds back the replies after it.
async function sendLinearReplies(board, failed, now) {
  const replies = await linearOutbox(board.dir);
  if (!replies.length) return;
  if (!linearWorks()) { failed.push(`${board.route}: ${replies.length} Linear ${replies.length === 1 ? 'reply waits' : 'replies wait'} for Hub's Linear key`); return; }
  const linear = savedClient();
  for (const r of replies) {
    const post = { key: r.key, source: 'linear', what: 'a reply', ticket: ticketRef(r.issue), reply: r.reply };
    let comment, said;
    try {
      said = replies.findLast((other) => other.key === r.key) === r ? await withOffer(board, r.key, r.issue, r.text, linear) : { text: r.text };
      comment = await linear.postComment(r.issue, signed(said.text));
    } catch (e) { await recordPost(board.dir, { ...post, error: e.message }, new Date(now)); return; }
    await markLinearPosted(board.dir, r.name);
    if (said.at) await markOffered(board.dir, r.key, said.at);
    await recordPost(board.dir, { ...post, link: comment.url }, new Date(now));
  }
}

// A thread line as the mirror posts it: a builder's question and its answer as the board's status lines, under claude.
const mirrored = (m) => (Object.values(BUILDER_ASK).includes(m.kind) ? `**claude:** ${builderTalkWords(m)}` : `**${m.who}:** ${m.text}`);
// A thread line has no id of its own, and lines can share a millisecond: the mirror's cursor knows one by all it reads.
const lineId = (m) => createHash('sha1').update(JSON.stringify([m.ts, m.who, m.text])).digest('hex').slice(0, 16);
// board's mirror, once settled: the thread lines written since the last poll on each open task whose issue it covers, the
// ones that came from Linear left out, as one signed comment on its issue. The mirror starts from the first poll that
// sees the setting on, copying nothing written before, and ends when one sees it off. A copy is no thread message, so one
// that goes writes nothing, and one that fails a red line on its task through the seam (board/outside-posts.mjs
// recordPost); it is tried again with the next poll's lines.
async function mirrorThreads(board, failed, now) {
  const tasks = [];
  for (const task of linearTasks(board)) if (await covers(board, task.key)) tasks.push(task);
  if (!tasks.length) return;
  const mirror = await linearMirror(board.dir);
  const linear = savedClient();
  let threads;
  try { threads = await threadsEntries(board.dir, tasks.map((t) => t.key)); }
  catch (e) { failed.push(`${board.route}: could not read its tasks' threads for Linear (${e.message})`); return; }
  for (const task of tasks) {
    const cursor = { at: mirror.at[task.key] ?? mirror.since, from: mirror.from?.[task.key], ids: mirror.ids?.[task.key] };
    const lines = threads.get(task.key).filter((m) => unread(cursor, lineId(m), String(m.ts)) && m.via !== 'linear' && m.text);
    if (!lines.length) continue;
    const post = { key: task.key, source: 'linear', what: "the thread's new lines", ticket: ticketRef(task.ticket) };
    let comment, said;
    try {
      said = await withOffer(board, task.key, task.ticket, lines.map(mirrored).join('\n\n'), linear);
      comment = await linear.postComment(task.ticket, signed(said.text));
    } catch (e) { await recordPost(board.dir, { ...post, error: e.message }, new Date(now)); continue; }
    await markMirrored(board.dir, task.key, passed(cursor, lines.map((m) => [lineId(m), String(m.ts)])));
    if (said.at) await markOffered(board.dir, task.key, said.at);
    await recordPost(board.dir, { ...post, link: comment.url }, new Date(now));
  }
}
