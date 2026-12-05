// docs/adr/2026-11-15-0130-an-at-kickflip-in-a-slack-dm-is-filed-as-a-routed-ask.md
// docs/adr/2026-12-04-0800-slack-goes-through-claudes-slack-connector-once-a-minute.md
// A message saying kickflip, with or without the @, in one of the owner's 1:1 Slack DMs, from anyone, goes to the router
// as a request, which files it as a routed ask on the board it fits; the board refuses to sort that ask ready before the
// owner stages its card. The hub's Slack call (slack-poll.mjs) searches the DMs after intake's mark (askReads) and hands
// the matches here (fileSlackAsks). A filed message gets the received status's reaction, 👀 by default, queued for the
// next call. The request's words are the thread up to the match: the opener and the replies before it, then the match,
// each as "<name>: <text>". Its from names the Slack thread, {channel, thread_ts, ts, reacted}, reacted the received
// status's emoji (statusEmojis), the reaction the task's status then adds to
// (docs/adr/2026-11-23-0010-a-slack-message-on-a-task-shows-where-it-stands-as-one-reaction.md).
// Not filed: a group DM or channel, our own signed-off posts, a thread already filed, and a board's day thread or its
// posts' threads, where an @kickflip is a slack-question (review-send.mjs hearReviews).
// ~/.claude/kickflip/slack-intake.json holds since, the Slack ts intake reads after, and threads, each filed thread's
// "<channel>:<thread_ts>" mapped to its match's ts. Intake starts at its first call, past every match already there,
// and keeps a thread for KEEP_DAYS.
import os from 'node:os';
import path from 'node:path';
import { appendEvent, isListening, listBoards, readJSON, saveJSON } from './boards.mjs';
import { isSignedOff, readSlack, statusEmojis, slackMrkdwn } from './slack.mjs';
import { queueRequest } from './router.mjs';
import { namesKickflip } from './codeword.mjs';
import { queueSlack } from './slack-queue.mjs';
import { appendMessage, appendStatus } from '../board/cards.mjs';
import { boardPosts, followedSlackThreads, markSlackPost, markSlackThreadHeard, markSlackWait, recordSlackStatus, slackOutbox, slackStatusDue } from '../board/slack-store.mjs';

const INTAKE_FILE = path.join(os.homedir(), '.claude', 'kickflip', 'slack-intake.json');
const KEEP_DAYS = 30;

// What the call reads for intake: {asks_since}, intake's mark, or null before intake's first call, which reads none
// and sets the mark at now.
export function askReads(now = new Date()) {
  const saved = readJSON(INTAKE_FILE, null);
  if (saved) return { asks_since: saved.since };
  saveJSON(INTAKE_FILE, { since: String(now.getTime() / 1000), threads: {} });
  return { asks_since: null };
}

// Files each new kickflip DM the call found as a queued request, which the router then routes at once. asks: the call's
// asks. → {filed: ['<name> in <channel>: <link>'], failed: [why]}
export async function fileSlackAsks({ asks, boards = listBoards(), now = new Date() }) {
  const filed = [];
  const failed = [];
  const saved = readJSON(INTAKE_FILE, null);
  if (!saved) return { filed, failed };
  const horizon = Math.max(Number(saved.since), now.getTime() / 1000 - KEEP_DAYS * 86400);
  const state = { since: saved.since, threads: Object.fromEntries(Object.entries(saved.threads).filter(([, ts]) => Number(ts) > horizon)) };
  const key = (m) => `${m.channel}:${m.thread_ts || m.ts}`;
  const fresh = asks.filter((m) => m.channel?.startsWith('D') && Number(m.ts) > Number(saved.since) && namesKickflip(m.text) && !isSignedOff(m.text) && !state.threads[key(m)])
    .sort((a, b) => Number(a.ts) - Number(b.ts));
  const ours = new Set();
  if (fresh.length) {
    for (const board of boards) {
      try { for (const ts of await boardPosts(board.dir)) ours.add(ts); } catch (e) { failed.push(`${board.route}: reading its Slack posts: ${e.message}`); }
    }
  }
  const received = statusEmojis().received;
  for (const m of fresh) {
    const thread = m.thread_ts || m.ts;
    if (state.threads[key(m)] || ours.has(thread)) continue;
    const name = m.name || m.user;
    try {
      const words = [...(thread === m.ts ? [] : m.before || []), { name, text: m.text }].map((w) => `${w.name}: ${w.text}`).join('\n\n');
      await queueRequest({ text: words, from: { via: 'slack', by: name, link: m.permalink, slack: { channel: m.channel, thread_ts: thread, ts: m.ts, reacted: received } } });
      await queueSlack({ what: `:${received}: on ${m.permalink}`, react: { channel: m.channel, ts: m.ts, name: received } });
      state.threads[key(m)] = m.ts;
      saveJSON(INTAKE_FILE, state);
      filed.push(`${name} in ${m.channel}: ${m.permalink}`);
    } catch (e) { failed.push(`filing ${m.permalink}: ${e.message}`); }
  }
  state.since = String(Math.max(Number(state.since), ...asks.filter((m) => m.channel?.startsWith('D')).map((m) => Number(m.ts)).filter(Number.isFinite)));
  saveJSON(INTAKE_FILE, state);
  return { filed, failed };
}

// docs/adr/2026-11-15-1530-later-replies-in-a-slack-filed-tasks-thread-land-on-the-task.md
// The threads the call reads for the boards' Slack-filed tasks that aren't Done: [{channel, thread_ts, after}], after
// the newest reply read. → {reads, follows: [{board, thread}]}
export async function followReads(boards = listBoards()) {
  const reads = [];
  const follows = [];
  for (const board of boards) {
    for (const thread of await followedSlackThreads(board.dir)) {
      follows.push({ board, thread });
      if (!reads.some((r) => r.channel === thread.channel && r.thread_ts === thread.thread_ts)) reads.push({ channel: thread.channel, thread_ts: thread.thread_ts, after: thread.heard });
    }
  }
  return { reads, follows };
}

// Each new reply in the Slack thread an open task was filed from lands on the task, until the task is Done. The
// @kickflip's sender's replies and the owner's naming @kickflip are item-message events, which wake the orchestrator as
// the owner's own message does, drawn under the sender's name with Slack and the reply's permalink; every other reply is
// a thread line under its writer's name, which wakes no one. A file in a reply is its name and permalink.
// Not copied: the boards' own posts, the owner's signed-off ones (the hub's), a bot's, and an empty one. Each reply is
// marked read once it is in, so a failure part way copies none twice. follows: followReads' follows; threads: the call's
// threads. → {copied: ['<route> <key>: <name>'], failed: [why]}
export async function followSlackAsks({ follows, threads }) {
  const copied = [];
  const failed = [];
  const owner = readSlack().owner_slack_user;
  const domain = readSlack().slack_domain;
  for (const { board, thread } of follows) {
    const read = threads.find((t) => t.channel === thread.channel && t.thread_ts === thread.thread_ts);
    if (!read) continue;
    try {
      const ours = await boardPosts(board.dir);
      for (const m of read.messages.filter((x) => Number(x.ts) > Number(thread.heard)).sort((a, b) => Number(a.ts) - Number(b.ts))) {
        const text = [m.text, ...(m.files || []).map((f) => `${f.name}: ${f.permalink}`)].filter((t) => t?.trim()).join('\n');
        if (!m.bot && text && !ours.has(m.ts) && !(m.user === owner && isSignedOff(m.text))) {
          const origin = domain ? `https://${domain}.slack.com` : new URL(thread.link).origin;
          const link = `${origin}/archives/${thread.channel}/p${m.ts.replace('.', '')}?thread_ts=${thread.thread_ts}&cid=${thread.channel}`;
          const theirs = m.user === owner ? null : m.name || m.user;
          if (theirs === thread.by || (!theirs && namesKickflip(m.text))) {
            await appendEvent(board, 'item-message', { key: thread.key, text, sendId: `slack:${thread.channel}:${m.ts}`, slack: { ...(theirs ? { by: theirs } : {}), link, thread: { channel: thread.channel, thread_ts: thread.thread_ts } } });
          } else await appendMessage(board.dir, thread.key, { text, who: theirs || 'love', via: 'slack', link });
          copied.push(`${board.route} ${thread.key}: ${m.name || m.user}`);
        }
        await markSlackThreadHeard(board.dir, thread, m.ts);
      }
    } catch (e) { failed.push(`${board.route}: following ${thread.key}'s Slack thread: ${e.message}`); }
  }
  return { copied, failed };
}

// docs/adr/2026-11-16-1700-replies-to-a-slack-message-post-into-its-slack-thread.md
// The orchestrator's replies to a Slack-filed task's Slack messages (the @kickflip ask, or a Slack reply copied onto the
// task) post into its Slack thread as the owner, signed off, in the order written; once the task is Done, one end line
// follows and nothing more posts. While the task has an open question, one "Waiting on owner: <question>" line posts per
// question (slack-store.mjs ownerWaitWords), after the replies; a wait that clears and a new one post again. Replies and
// the question's words post as Slack mrkdwn (slack.mjs slackMrkdwn). A thread's posts go one per call, in order, so a
// failed one holds back the thread's later posts; its first failure writes one fault line on the card.
// → the sends, as slack-out.mjs takes them
export async function replySends(boards = listBoards()) {
  const sends = [];
  for (const board of boards) {
    for (const thread of await slackOutbox(board.dir)) {
      const posts = [...thread.replies.map((r) => ({ ...r, text: slackMrkdwn(r.text), what: 'a reply' })), ...(thread.end ? [{ ...thread.end, what: 'its end line' }] : []),
        ...(thread.wait ? [{ text: `Waiting on owner: ${slackMrkdwn(thread.wait)}`, what: 'a wait line', wait: thread.wait }] : [])];
      const [p] = posts;
      if (!p) continue;
      sends.push({
        id: `reply:${board.route}:${thread.key}:${p.wait ? 'wait' : p.name || 'end'}`, what: `${board.route} ${thread.key}: ${p.what}`,
        channel: thread.channel, thread_ts: thread.thread_ts, text: p.text,
        record: ({ ts }) => (p.wait ? markSlackWait(board.dir, thread, p.wait, ts) : markSlackPost(board.dir, thread, p.name, { ts })),
        fail: async (error) => {
          if (p.failed || p.wait) return;
          await markSlackPost(board.dir, thread, p.name, { failed: true });
          await appendStatus(board.dir, thread.key, 'slack-post-failed', { what: p.what, error });
        },
      });
    }
  }
  return sends;
}

// docs/adr/2026-11-23-0010-a-slack-message-on-a-task-shows-where-it-stands-as-one-reaction.md
// Each Slack message on a Slack-filed task shows where it stands with its status's reaction, added as it moves on
// (slack-store.mjs slackStatusDue): 👀 received, 🤔 thinking, ✋ waiting on the owner, ✅ done, or Hub › Slack's picks.
// listening(board) says whether the board's session hears its events. → the sends, as slack-out.mjs takes them
export async function statusSends(boards = listBoards(), listening = (board) => isListening(board)) {
  const emojis = statusEmojis();
  const sends = [];
  for (const board of boards) {
    for (const r of await slackStatusDue(board.dir, { emojis, listening: () => listening(board) })) {
      sends.push({ id: `status:${board.route}:${r.channel}:${r.ts}:${r.emoji}`, what: `${board.route} ${r.key}: :${r.emoji}:`, react: { channel: r.channel, ts: r.ts, name: r.emoji }, record: () => recordSlackStatus(board.dir, r) });
    }
  }
  return sends;
}
