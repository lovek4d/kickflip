// [A message that wants the owner's answer gets a private recommended reply](../docs/adr/2026-12-08-2330-a-message-that-wants-the-owners-answer-gets-a-private-recommended-reply.md):
// the orchestrator's recommended reply to a Slack, GitHub or Linear message that names no kickflip but wants the
// owner's answer. It is stored on the task's item as one of its `recommends`, which the card reads as the owner's
// Action needed, "Reply to <source> message", and written as the orchestrator's thread line carrying `recommend`, which
// the page draws as private with its footer's send. It clears when the hub reads the owner's own later message at that
// source (clearRecommends) or on the owner's skip (dismissRecommend).
// [The owner's confirmed tap sends a recommended reply](../docs/adr/2026-12-14-1830-the-owners-confirmed-tap-sends-a-recommended-reply.md):
// the owner's Send posts it, as their own words, where the message was written (sendRecommend).
import crypto from 'node:crypto';
import { appendCommand, appendThreadLine, loadToChange, messageText, readThreadLog, refuseCites, threadFile } from './cards.mjs';
import { readItem } from './done-archive.mjs';
import { outsideOf } from './domain.mjs';
import { respondLabel } from './owner-action.mjs';
import { takeOffQueue, waitingOn } from './pr-comments.mjs';
import { editItem } from './edit-item.mjs';
import { boardConfig, readEvents } from './files.mjs';
import { fail, needSite } from './checks.mjs';
import { settingsOf } from './settings.mjs';
import { recordPost } from './outside-posts.mjs';
import { postToPR, marked } from '../hub/pr-report.mjs';
import { queueSlack } from '../hub/slack-queue.mjs';
import { readSlack, SLACK_OFF, slackMarkdown, slackOn } from '../hub/slack.mjs';
import { LINEAR_NEEDS_KEY, savedClient } from '../tickets/linear.mjs';
import { ticketRef } from '../shared/refs.mjs';

// The source of message id on card key, with what the owner's later message there matches: a Slack or Linear message
// is its event, a PR comment one waiting on the card, a review's inline comment among them, waiting being what
// waitingOn found for id (an inline one's thread named by its first comment).
async function sourceOf(site, key, id, waiting) {
  const event = (await readEvents(site)).find((e) => e.id === id && e.kind === 'item-message' && e.data?.key === key);
  const outside = event && outsideOf(event);
  // Who wrote it, which Send's confirm names.
  const by = outside?.by ? { by: outside.by } : {};
  if (outside?.source === 'slack') return { source: 'slack', url: outside.link, channel: outside.thread.channel, thread_ts: outside.thread.thread_ts, ...by };
  if (outside?.source === 'linear') return { source: 'linear', url: outside.link, issue: outside.issue, ...by };
  // A GitHub issue comment answers as a PR's conversation does: its repo and number, no inline thread.
  if (outside?.source === 'github') {
    const [repo, n] = outside.issue.split('#');
    return { source: 'github', url: outside.link, repo, pr: Number(n), thread: null, ...by };
  }
  if (event) fail(`item recommend takes a Slack, GitHub or Linear message: "${id}" is a board message, which the thread answers`);
  if (!waiting) refuseNotWaiting(key, id);
  const { comment, finding } = waiting;
  const inline = finding || (comment.kind === 'review_comment' ? comment : undefined);
  return { source: 'github', url: (finding || comment).url, repo: comment.repo, pr: comment.pr, thread: inline ? inline.in_reply_to ?? inline.id : null, ...(comment.who ? { by: comment.who } : {}) };
}

const refuseNotWaiting = (key, id) => fail(`no Slack or Linear message "${id}" on ${key} and no PR comment ${id} waits on it: item recommend takes the id its wait names`);

// `item recommend <task> <message id> --text|--file`: records words, the reply the orchestrator recommends to the owner
// for message id, and ends the message's wait as handling it does: a Slack message's no-reply mark, a PR comment off its
// queue; a Linear message's wait ends at the line itself. A second recommendation for the same message replaces the
// first. → {lines}
export async function recommendReply(site, key, messageId, words) {
  needSite(site);
  const id = String(messageId);
  const reply = messageText(words);
  // The owner's Send posts it where the message was written, off the board.
  await refuseCites(site, [reply]);
  const at = new Date().toISOString();
  const queued = waitingOn((await loadToChange(site, key)).item, id);
  const rec = { id: `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, at, message: id, ...await sourceOf(site, key, id, queued) };
  await editItem(site, key, (item) => {
    if (rec.source === 'slack') item.no_reply = { ...item.no_reply, [id]: at };
    // A GitHub issue comment's message is an event, with nothing queued.
    if (rec.source === 'github' && queued) {
      const { comment, finding } = waitingOn(item, id) || refuseNotWaiting(key, id);
      takeOffQueue(item, comment, finding && [finding]);
    }
    item.recommends = [...(item.recommends || []).filter((r) => r.message !== id), rec];
  });
  await appendThreadLine(site, key, { ts: at, who: 'claude', text: reply, recommend: { id: rec.id, source: rec.source, url: rec.url } });
  return { lines: [`recommended a reply to message ${id} on ${key}: it reads Action needed, ${respondLabel(rec)}`] };
}

// Whether heard, the owner's own message at a source ({source, at, channel, thread_ts | repo, pr, thread | issue}),
// answers recommendation r: written after it, in the same Slack thread, on the same Linear issue, or on the same PR,
// in r's inline thread or, for any of the PR's, on its conversation (thread null).
const answers = (heard, r) => heard.source === r.source && String(heard.at) > String(r.at) && ({
  slack: () => heard.channel === r.channel && heard.thread_ts === r.thread_ts,
  linear: () => heard.issue === r.issue,
  github: () => heard.repo === r.repo && heard.pr === r.pr && (heard.thread == null || heard.thread === r.thread),
})[r.source]();

// Takes each recommendation picks(r) says off card key. → those taken off
const takeOff = (site, key, picks) => editItem(site, key, (item) => {
  const gone = (item.recommends || []).filter(picks);
  const kept = (item.recommends || []).filter((r) => !gone.includes(r));
  if (kept.length) item.recommends = kept; else delete item.recommends;
  return gone;
});

// The hub's read of the owner's own message heard on card key clears each recommendation it answers, with a grey line
// for each. One sent or sending stays, so its line keeps reading Sent once it goes.
export async function clearRecommends(site, key, heard) {
  for (const r of await takeOff(site, key, (r) => !r.sent && !r.sending && answers(heard, r))) await appendCommand(site, key, { command: 'recommend-cleared', text: `${respondLabel(r)} cleared: you answered there` });
}

const stored = async (site, key, id) => ((await readItem(site, key)).item.recommends || []).find((x) => x.id === id);
const waiting = async (site, key, id) => (await stored(site, key, id)) || fail(`no recommended reply ${id} waits on ${key}`);

// The owner's skip in the reply's footer: recommendation id needs no answer.
export async function dismissRecommend(site, key, id, { sendId } = {}) {
  await waiting(site, key, id);
  const [r] = await takeOff(site, key, (x) => x.id === id && !x.sending && !x.posting && !x.sent);
  if (!r) fail(`the recommended reply ${id} on ${key} is sending or sent, so it takes no skip`);
  await appendCommand(site, key, { who: 'love', command: 'recommend-dismissed', text: `Dismissed ${respondLabel(r)}`, sendId });
}

// Refuses a Send of recommendation r that went, or is going, already.
const refuseSent = (key, r) => { if (r.sent || r.sending) fail(`the recommended reply ${r.id} on ${key} is already ${r.sent ? 'sent' : 'sending'}`); };
// Sets recommendation id's fields, deleting each set undefined. check is given it as stored, and throws to set nothing.
const setRec = (site, key, id, fields, check = (_key, _r) => {}) => editItem(site, key, (item) => {
  const r = (item.recommends || []).find((x) => x.id === id) || fail(`no recommended reply ${id} waits on ${key}`);
  check(key, r);
  for (const [k, v] of Object.entries(fields)) if (v === undefined) delete r[k]; else r[k] = v;
});
// Recommendation r's post as recordPost (outside-posts.mjs) records it: link once it went, else error.
const postOf = (key, r, { link = undefined, error = undefined, whole = undefined }) => ({ key, source: r.source, what: 'a recommended reply', reply: undefined, link, error, whole,
  pr: r.source === 'github' ? { type: 'pr', project: r.repo, id: r.pr } : undefined, ticket: r.source === 'linear' ? ticketRef(r.issue) : undefined });
const sentNow = (url) => ({ sent: { at: new Date().toISOString(), url }, sending: undefined, failed: undefined });

// The places a recommended reply posts to, each its existing writer, which tests replace.
const WRITERS = { post: postToPR, linear: savedClient, queue: queueSlack };

// The owner's Send, after the page's confirm: the words of recommendation id's line go, unsigned as the owner's own,
// where the message it answers was written, each noted as ours so no poll hears it as the owner's: on GitHub through
// the PR comment API, in its inline thread or on the PR's conversation, carrying only the marker; on Linear through
// the client's postComment, which notes it; to Slack through the hub's send queue, whose poll notes it once posted
// (recommendPosted). The post goes through the one seam for a task's posts. Sent stores the post's link, which takes
// it off the card's Action needed. Only a Slack send stores sending, since the queue's record or drop always settles it.
// [A change sent again runs once and never undoes a newer one](../docs/adr/2026-12-26-1400-a-change-sent-again-runs-once-and-never-undoes-a-newer-one.md)
// A post the board knows didn't arrive fails with a 503 and records nothing, so the page sends it again: GitHub's limit
// turned it away, or Linear didn't take it, whose comment has an id made from the reply, so the same one twice is one
// comment. A refusal reads failed. One GitHub never answered, or that a server died in the middle of, may have arrived:
// it reads unsure, and only a new confirmed Send posts it again. sendId is the page's send, which gets the answer it got
// the first time when it comes again.
/** @param {string} site @param {string} key @param {string} id @param {{sendId?: string | null, writers?: {post: Function, linear: () => any, queue: Function}}} [options] */
export async function sendRecommend(site, key, id, { sendId = null, writers = WRITERS } = {}) {
  const flight = `${site}\n${key}\n${id}`;
  if (inFlight.has(flight)) fail(`the recommended reply ${id} on ${key} is already sending`);
  inFlight.add(flight);
  try { await sendOnce(site, key, id, sendId ?? undefined, writers); } finally { inFlight.delete(flight); }
}
// The Sends this process has started and not yet settled, by site, card and recommendation, each refusing another.
const inFlight = new Set();
const UNSURE = 'GitHub didn’t say whether it took this reply. Look there before you send it again';
// The id of recommendation r's comment on Linear, a UUID.
const commentId = (site, r) => crypto.createHash('sha256').update(`${site}\n${r.id}`).digest('hex')
  .replace(/^(.{8})(.{4}).(.{3}).(.{3})(.{12}).*$/, '$1-$2-4$3-8$4-$5');

async function sendOnce(site, key, id, sendId, writers) {
  const r = await waiting(site, key, id);
  if (sendId && r.send === sendId) {
    if (r.sent || r.sending) return;
    if (r.failed) fail(r.failed);
  }
  refuseSent(key, r);
  const line = (await readThreadLog(threadFile(site, key))).find((m) => m.recommend?.id === id) || fail(`no line on ${key} holds the recommended reply ${id}`);
  const start = { send: sendId, failed: undefined, unsure: undefined };
  if (r.source === 'slack') {
    if (!slackOn()) fail(`${SLACK_OFF}, so this reply can't be sent`);
    await setRec(site, key, id, { ...start, sending: new Date().toISOString() }, refuseSent);
    await writers.queue({ what: `${key}'s recommended reply`, channel: r.channel, thread_ts: r.thread_ts, text: slackMarkdown(line.text), signed: false, recommend: { site, key, id } });
    return;
  }
  const drop = async (why, { whole = undefined, unsure = undefined } = {}) => {
    await setRec(site, key, id, { send: sendId, posting: undefined, unsure });
    await recommendDropped({ site, key, id }, why, whole);
    fail(why);
  };
  if (r.posting) await drop(UNSURE, { unsure: true });
  let url;
  try {
    if (r.source === 'github') {
      const { github_login: login } = settingsOf(await boardConfig(site));
      await setRec(site, key, id, { ...start, posting: new Date().toISOString() }, refuseSent);
      url = await writers.post({ repo: r.repo, pr: r.pr, replyTo: r.thread == null ? undefined : String(r.thread), body: marked(line.text), login });
    } else {
      const client = writers.linear() || fail(LINEAR_NEEDS_KEY);
      url = (await client.postComment(r.issue, line.text, { id: commentId(site, r) })).url;
    }
  } catch (e) {
    if (e.unsure) await drop(UNSURE, { whole: e.whole ?? e.message, unsure: true });
    if (!e.limited && !(e.status >= 500 && !e.refused)) await drop(e.message, { whole: e.whole });
    await setRec(site, key, id, { posting: undefined });
    throw Object.assign(new Error(e.message), { status: 503 });
  }
  await setRec(site, key, id, { ...start, posting: undefined, ...sentNow(url) });
  await recordPost(site, postOf(key, r, { link: url }));
}

// A queued Slack send of a recommended reply, {site, key, id}, posted at {channel, ts, thread_ts} (hub/slack-out.mjs):
// sent, linking the post when the hub knows the workspace's domain, else the message it answers. One the card dropped
// while the queue held it (a newer recommendation for the same message replaced it) records nothing, so its send
// still leaves the queue.
export async function recommendPosted({ site, key, id }, { channel, ts, thread_ts }) {
  const r = await stored(site, key, id);
  if (!r) return;
  const domain = readSlack().slack_domain;
  const url = domain ? `https://${domain}.slack.com/archives/${channel}/p${ts.replace('.', '')}?thread_ts=${thread_ts}&cid=${channel}` : r.url;
  await setRec(site, key, id, sentNow(url));
  await recordPost(site, postOf(key, r, { link: url }));
}
// A send of a recommended reply that failed, or a queued Slack one given up: failed, with a red line on the card,
// which folds whole, the whole error, where the sender has it.
/** @param {{site: string, key: string, id: string}} post @param {any} error @param {string} [whole] */
export async function recommendDropped({ site, key, id }, error, whole) {
  const r = await stored(site, key, id);
  if (!r) return;
  await setRec(site, key, id, { sending: undefined, failed: String(error) });
  await recordPost(site, postOf(key, r, { error: String(error), whole }));
}

// The page's taps on a recommended reply (unlogged-taps.mjs), each (site, key, id, {sendId}).
export const RECOMMEND_TAPS = new Map([['recommend-dismiss', dismissRecommend], ['recommend-send', sendRecommend]]);
