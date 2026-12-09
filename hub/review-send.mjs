// The hub sends what each board owes (board/slack-store.mjs reviewDue), as the owner through Claude's Slack connector, recording each send
// in the board's files as board/slack-store.mjs posts it
// (docs/adr/2026-12-04-0800-slack-goes-through-claudes-slack-connector-once-a-minute.md,
// docs/adr/2026-11-07-0300-slack-sends-hang-off-prs-and-go-out-from-the-hub-tick.md,
// docs/adr/2026-11-11-1600-review-posts-go-into-one-day-thread-per-board.md,
// docs/adr/2026-11-12-0044-a-day-thread-carries-only-each-prs-link.md,
// docs/adr/2026-11-14-0449-one-digest-opens-each-day-thread.md). Each reviewer gets one thread per board for each
// Slack day, in the owner's DM with them, and the day's digest opens it: from the review digest time on a weekday, or as the
// day's first link to that reviewer goes. Each PR's link goes in as a reply, and nothing else about the PR does: the
// digest's reply for a PR is its link to a reviewer it hasn't gone to. Each posted link and reply is reacted to with its
// PR's state once; the connector can't remove a reaction or edit a message, so neither is ever sent. A failed send stays
// owed and goes again next call. The same call hears the day threads (hearReviews).
import { appendEvent, listBoards } from './boards.mjs';
import { isSignedOff, prEmojis, readSlack } from './slack.mjs';
import { namesKickflip } from './codeword.mjs';
import { reviewDue, postLink, recordReaction, digestSends, recordDigestPost, dayThread, heardThreads, markHeard, boardPosts } from '../board/slack-store.mjs';

// The sends one board's review owes, as slack-out.mjs takes them. A reviewer whose digest goes in this call gets no
// link in it: the digest's reply for a PR may be that link, so their links wait for the next call.
async function boardSends(board, now) {
  const due = await reviewDue(board.dir, { now, emojis: async () => prEmojis() });
  if (due.waiting) return [];
  const sends = [];
  const digested = new Map();
  for (const reviewer of (due.digest?.reviewers || []).filter((r) => r.owed)) {
    const date = due.digest.date;
    const parts = await digestSends(board.dir, date, reviewer, reviewer.sent?.channel || reviewer.dm || reviewer.slack_user);
    const id = (part) => `digest:${board.route}:${date}:${reviewer.name}:${part}`;
    digested.set(reviewer.name, true);
    for (const p of parts) {
      sends.push({
        id: id(p.part), what: `${board.route}: digest ${p.part === 'header' ? 'header' : 'reply'} to ${reviewer.name}`, channel: p.channel, text: p.text,
        ...(p.thread_ts ? { thread_ts: p.thread_ts } : p.part === 'header' ? {} : { thread_of: id('header') }),
        record: (r) => recordDigestPost(board.dir, date, reviewer.name, p.part, r),
      });
    }
  }
  for (const link of due.links) {
    if (digested.has(link.reviewer)) continue;
    // A link waits on its reviewer's day thread, which their digest opens.
    const thread = await dayThread(board.dir, due.date, link.reviewer);
    if (!thread) continue;
    sends.push({
      id: `link:${board.route}:${link.pr}:${link.reviewer}`, what: `${board.route}: link to ${link.reviewer} on ${link.pr}`, channel: thread.channel, thread_ts: thread.ts, text: link.text,
      record: (r) => postLink(board.dir, link, { channel: r.channel, ts: thread.ts }, async () => r.ts),
    });
  }
  for (const r of due.reactions) {
    sends.push({ id: `react:${board.route}:${r.pr}:${r.reviewer}:${r.reply ?? 'link'}:${r.emoji}`, what: `${board.route}: :${r.emoji}: for ${r.reviewer} on ${r.pr}`,
      react: { channel: r.channel, ts: r.ts, name: r.emoji }, record: () => recordReaction(board.dir, r) });
  }
  return sends;
}

// boards: listBoards()'s {route, dir, title}. → every send the boards' reviews owe; a board whose review can't be read
// is in failed.
export async function reviewSends({ boards = listBoards(), now = new Date() } = {}) {
  const sends = [];
  const failed = [];
  for (const board of boards) {
    try { sends.push(...await boardSends(board, now)); } catch (e) { failed.push(`${board.route}: ${e.message}`); }
  }
  return { sends, failed };
}

// docs/adr/2026-11-12-0000-reviewers-ask-the-board-in-the-day-thread.md
// The day threads the call reads: [{channel, thread_ts, after}], after the newest message heard. → {reads, hears:
// [{board, thread}]}
export async function hearReads({ boards = listBoards(), now = new Date() } = {}) {
  const reads = [];
  const hears = [];
  for (const board of boards) {
    for (const thread of await heardThreads(board.dir, now)) {
      hears.push({ board, thread });
      reads.push({ channel: thread.channel, thread_ts: thread.ts, after: thread.heard || thread.ts });
    }
  }
  return { reads, hears };
}

// Each new message in a day thread the hub still hears wakes its board with a slack-question event {reviewer, channel,
// thread_ts, ts, from, answer, name, text}: where the message is and its words, which the orchestrator reads with
// `slack thread`, as no session reads Slack. The board's own posts and the hub's signed-off ones wake nobody; the
// message, anyone's, takes an answer only when it names kickflip (codeword.mjs). Each message is marked heard once its event is in, so
// a failure part way wakes no message twice. hears: hearReads' hears; threads: the call's threads.
// → {sent: ['<route>: slack-question from <who>'], failed: [why]}
export async function hearReviews({ hears, threads }) {
  const sent = [];
  const failed = [];
  const owner = readSlack().owner_slack_user;
  for (const { board, thread } of hears) {
    const read = threads.find((t) => t.channel === thread.channel && t.thread_ts === thread.ts);
    if (!read) continue;
    const heard = thread.heard || thread.ts;
    try {
      const ours = await boardPosts(board.dir);
      for (const m of read.messages.filter((x) => Number(x.ts) > Number(heard)).sort((a, b) => Number(a.ts) - Number(b.ts))) {
        if (!m.bot && !ours.has(m.ts) && !(m.user === owner && isSignedOff(m.text))) {
          const from = m.user === owner ? 'owner' : 'reviewer';
          await appendEvent(board, 'slack-question', { reviewer: thread.reviewer, channel: thread.channel, thread_ts: thread.ts, ts: m.ts, from, answer: namesKickflip(m.text), name: m.name || m.user, text: m.text });
          sent.push(`${board.route}: slack-question from ${from === 'owner' ? 'the owner' : thread.reviewer}`);
        }
        await markHeard(board.dir, thread, m.ts);
      }
    } catch (e) { failed.push(`${board.route}: hearing ${thread.reviewer}'s ${thread.date} thread: ${e.message}`); }
  }
  return { sent, failed };
}
