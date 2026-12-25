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
// Not filed: a group DM or channel, Slackbot's notices and a bot's or app's posts, our own posts (ours, as the poll marks them),
// a thread already filed, and a thread one of our posts opened, such as a board's day thread, where one naming kickflip is a
// slack-question (review-send.mjs hearReviews). Each is still moved past. A thread is already filed when intake filed
// it, or when any board's ask came from that thread or permalink, whatever its task became, so nothing is filed twice;
// the run names those it skips.
// ~/.claude/kickflip/slack-intake.json holds since, the Slack ts intake reads after, and threads, each filed thread's
// "<channel>:<thread_ts>" mapped to its match's ts. Intake starts at its first call, past every match already there,
// and keeps a thread for KEEP_DAYS.
import os from 'node:os';
import path from 'node:path';
import { appendEvent, eachBoard, isListening, listBoards, readState, saveJSON } from './boards.mjs';
import { readSlack, statusEmojis, slackMarkdown } from './slack.mjs';
import { queueRequest } from './router.mjs';
import { namesKickflip } from './codeword.mjs';
import { queueSlack } from './slack-queue.mjs';
import { recordDropped, recordPost } from '../board/outside-posts.mjs';
import { clearRecommends } from '../board/recommend.mjs';
import { filedSlackAsks, followedSlackThreads, markSlackPost, markSlackThreadHeard, recordSlackStatus, slackOutbox, slackStatusDue } from '../board/slack-store.mjs';

const INTAKE_FILE = path.join(os.homedir(), '.claude', 'kickflip', 'slack-intake.json');
const KEEP_DAYS = 30;
// The user id Slack's own notices (reminders, tips) come from.
const SLACKBOT = 'USLACKBOT';

// What the call reads for intake: {asks_since}, intake's mark, or null before intake's first call, which reads none
// and sets the mark at now. An intake file that can't be read reads none and keeps its mark, failed saying so.
export function askReads(now = new Date(), failed = []) {
  let saved;
  try { saved = readState(INTAKE_FILE, null); } catch (e) { failed.push(e.message); return { asks_since: null }; }
  if (saved) return { asks_since: saved.since };
  saveJSON(INTAKE_FILE, { since: String(now.getTime() / 1000), threads: {} });
  return { asks_since: null };
}

// Files each new kickflip DM the call found as a queued request, which the router then routes at once. asks: the call's
// asks, as the poll marks them. → {filed: ['<name> in <channel>: <link>'], skipped: ['<link>: a thread already filed'], failed: [why]}
export async function fileSlackAsks({ asks, boards = listBoards(), now = new Date() }) {
  const filed = [];
  const skipped = [];
  const failed = [];
  const saved = readState(INTAKE_FILE, null);
  if (!saved) return { filed, skipped, failed };
  const horizon = Math.max(Number(saved.since), now.getTime() / 1000 - KEEP_DAYS * 86400);
  const state = { since: saved.since, threads: Object.fromEntries(Object.entries(saved.threads).filter(([, ts]) => Number(ts) > horizon)) };
  const key = (m) => `${m.channel}:${m.thread_ts || m.ts}`;
  const fresh = asks.filter((m) => m.channel?.startsWith('D') && Number(m.ts) > Number(saved.since) && m.user !== SLACKBOT && !m.bot && namesKickflip(m.text) && !m.ours && !state.threads[key(m)])
    .sort((a, b) => Number(a.ts) - Number(b.ts));
  const filedBefore = new Set();
  if (fresh.length) {
    await eachBoard(boards, failed, async (board) => { for (const id of await filedSlackAsks(board.dir)) filedBefore.add(id); });
    // Any of these may be filed on the board that couldn't be read, so none is, and the mark stays for the next call.
    if (failed.length) return { filed, skipped, failed };
  }
  const received = statusEmojis().received;
  for (const m of fresh) {
    const thread = m.thread_ts || m.ts;
    if (state.threads[key(m)] || m.thread_ours) continue;
    if (filedBefore.has(key(m)) || filedBefore.has(m.permalink)) { skipped.push(`${m.permalink}: a thread already filed`); continue; }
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
  return { filed, skipped, failed };
}

// docs/adr/2026-11-15-1530-later-replies-in-a-slack-filed-tasks-thread-land-on-the-task.md
// The threads the call reads for the boards' Slack-filed tasks that aren't Done: [{channel, thread_ts, after}], after
// the newest reply read. → {reads, follows: [{board, thread}]}, failed taking each board whose threads can't be read
export async function followReads(boards = listBoards(), failed = []) {
  const reads = [];
  const follows = [];
  await eachBoard(boards, failed, async (board) => {
    for (const thread of await followedSlackThreads(board.dir)) {
      follows.push({ board, thread });
      if (!reads.some((r) => r.channel === thread.channel && r.thread_ts === thread.thread_ts)) reads.push({ channel: thread.channel, thread_ts: thread.thread_ts, after: thread.heard });
    }
  });
  return { reads, follows };
}

// Each new reply in the Slack thread an open task was filed from lands on the task, until the task is Done, as an
// item-message event that wakes the orchestrator, drawn under the sender's name with Slack and the reply's permalink
// ([Every message wakes the orchestrator; only a kickflip message gets LLM words back](../docs/adr/2026-12-08-2304-every-message-wakes-the-orchestrator-and-only-a-kickflip-message-gets-llm-words-back.md)).
// The owner's naming kickflip has no sender name, so it is the owner's word; their other replies carry their name, as a
// teammate's do. A file in a reply is its name and permalink. The owner's own reply clears each recommended reply
// waiting on a message of that thread ([A message that wants the owner's answer gets a private recommended reply](../docs/adr/2026-12-08-2330-a-message-that-wants-the-owners-answer-gets-a-private-recommended-reply.md)).
// Not copied: our own posts, a bot's, and an empty one. Each reply is marked read once it is in, so a failure part way
// copies none twice. follows: followReads' follows; threads: the call's threads, as the poll marks them.
// → {copied: ['<route> <key>: <name>'], failed: [why]}
export async function followSlackAsks({ follows, threads }) {
  const copied = [];
  const failed = [];
  const owner = readSlack().owner_slack_user;
  const domain = readSlack().slack_domain;
  for (const { board, thread } of follows) {
    const read = threads.find((t) => t.channel === thread.channel && t.thread_ts === thread.thread_ts);
    if (!read) continue;
    try {
      for (const m of read.messages.filter((x) => Number(x.ts) > Number(thread.heard)).sort((a, b) => Number(a.ts) - Number(b.ts))) {
        const text = [m.text, ...(m.files || []).map((f) => `${f.name}: ${f.permalink}`)].filter((t) => t?.trim()).join('\n');
        if (!m.bot && text && !m.ours) {
          const origin = domain ? `https://${domain}.slack.com` : new URL(thread.link).origin;
          const link = `${origin}/archives/${thread.channel}/p${m.ts.replace('.', '')}?thread_ts=${thread.thread_ts}&cid=${thread.channel}`;
          const theirs = m.user === owner && namesKickflip(m.text) ? null : m.name || m.user;
          await appendEvent(board, 'item-message', { key: thread.key, text, sendId: `slack:${thread.channel}:${m.ts}`, slack: { ...(theirs ? { by: theirs } : {}), link, thread: { channel: thread.channel, thread_ts: thread.thread_ts } } });
          if (m.user === owner) await clearRecommends(board.dir, thread.key, { source: 'slack', at: new Date(Number(m.ts) * 1000).toISOString(), channel: thread.channel, thread_ts: thread.thread_ts });
          copied.push(`${board.route} ${thread.key}: ${m.name || m.user}`);
        }
        await markSlackThreadHeard(board.dir, thread, m.ts);
      }
    } catch (e) { failed.push(`${board.route}: following ${thread.key}'s Slack thread: ${e.message}`); }
  }
  return { copied, failed };
}

// docs/adr/2026-11-16-1700-replies-to-a-slack-message-post-into-its-slack-thread.md
// The orchestrator's replies to a Slack-filed task's Slack messages (the ask it filed, or a Slack reply copied onto the
// task) post into its Slack thread as the owner, signed off, in the order written, and nothing else posts there: telling
// the asker where the task stands is the orchestrator's call. Replies post as the Markdown Claude's
// Slack tool reads (slack.mjs slackMarkdown). A thread's replies go one per call, in order, so a failed one holds back the thread's later
// ones until it is given up (slack-out.mjs).Each goes through the one seam for a task's posts (board/outside-posts.mjs recordPost): a posted reply is
// stamped with the time Slack gave it and its permalink, and a failure writes one fault line on the card until it goes.
// gone: the ids given up, which the thread's next reply passes. failed takes each board whose replies can't be read.
// → the sends, as slack-out.mjs takes them
export async function replySends(boards = listBoards(), gone = new Set(), failed = []) {
  const sends = [];
  const domain = readSlack().slack_domain;
  await eachBoard(boards, failed, async (board) => {
    for (const thread of await slackOutbox(board.dir)) {
      const idOf = (r) => `reply:${board.route}:${thread.key}:${r.name}`;
      const reply = thread.replies.find((r) => !gone.has(idOf(r)));
      if (!reply) continue;
      const post = { key: thread.key, source: 'slack', what: 'a reply', reply: reply.name };
      sends.push({
        id: idOf(reply), what: `${board.route} ${thread.key}: a reply`,
        channel: thread.channel, thread_ts: thread.thread_ts, text: slackMarkdown(reply.text),
        record: async ({ ts }) => {
          await markSlackPost(board.dir, reply.name, ts);
          const link = domain ? `https://${domain}.slack.com/archives/${thread.channel}/p${ts.replace('.', '')}?thread_ts=${thread.thread_ts}&cid=${thread.channel}` : undefined;
          await recordPost(board.dir, { ...post, link }, new Date(Number(ts) * 1000));
        },
        fail: (error) => recordPost(board.dir, { ...post, error }),
        drop: (error) => recordDropped(board.dir, { ...post, error }),
      });
    }
  });
  return sends;
}

// docs/adr/2026-11-23-0010-a-slack-message-on-a-task-shows-where-it-stands-as-one-reaction.md
// Each Slack message on a Slack-filed task shows where it stands with its status's reaction, added as it moves on
// (slack-store.mjs slackStatusDue): 👀 received, 🤔 thinking, ✋ waiting on the owner, ✅ done, or Hub › Slack's picks.
// listening(board) says whether the board's session hears its events. failed takes each board whose messages can't be
// read. → the sends, as slack-out.mjs takes them
export async function statusSends(boards = listBoards(), listening = (board) => isListening(board), failed = []) {
  const emojis = statusEmojis();
  const sends = [];
  await eachBoard(boards, failed, async (board) => {
    for (const r of await slackStatusDue(board.dir, { emojis, listening: () => listening(board) })) {
      sends.push({ id: `status:${board.route}:${r.channel}:${r.ts}:${r.emoji}`, what: `${board.route} ${r.key}: :${r.emoji}:`, react: { channel: r.channel, ts: r.ts, name: r.emoji }, record: () => recordSlackStatus(board.dir, r),
        drop: (error) => recordDropped(board.dir, { key: r.key, source: 'slack', what: `a :${r.emoji}: reaction`, error }) });
    }
  });
  return sends;
}
