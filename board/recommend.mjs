// [A message that wants the owner's answer gets a private recommended reply](../docs/adr/2026-12-08-2330-a-message-that-wants-the-owners-answer-gets-a-private-recommended-reply.md):
// the orchestrator's recommended reply to a Slack, GitHub or Linear message that names no kickflip but wants the
// owner's answer. It is stored on the task's item as one of its `recommends`, which the card reads as the owner's
// Action needed, "Reply to <source> message", and written as the orchestrator's thread line carrying `recommend`, which
// the page draws as private with Copy and Open message. Nothing posts it. It clears when the hub reads the owner's own
// later message at that source (clearRecommends) or on the owner's Dismiss (dismissRecommend).
import { appendCommand, appendThreadLine, loadItem, messageText, refuseCites, threadFile } from './cards.mjs';
import { githubIssueSourced, linearSourced, respondLabel, slackSourced } from './domain.mjs';
import { prComments } from '../shared/card-prs.mjs';
import { readEvents, writeJSON } from './files.mjs';
import { fail, needSite } from './checks.mjs';

// The source of message id on card key, with what the owner's later message there matches: a Slack or Linear message
// is its event, a PR comment one waiting on the card (an inline one's thread named by its first comment).
async function sourceOf(site, key, item, id) {
  const event = (await readEvents(site)).find((e) => e.id === id && e.kind === 'item-message' && e.data?.key === key);
  if (event && slackSourced(event)) return { source: 'slack', url: event.data.slack.link, channel: event.data.slack.thread.channel, thread_ts: event.data.slack.thread.thread_ts };
  if (event && linearSourced(event)) return { source: 'linear', url: event.data.linear.link, issue: event.data.linear.issue };
  // A GitHub issue comment answers as a PR's conversation does: its repo and number, no inline thread.
  if (event && githubIssueSourced(event)) {
    const [repo, n] = event.data.github.issue.split('#');
    return { source: 'github', url: event.data.github.link, repo, pr: Number(n), thread: null };
  }
  if (event) fail(`item recommend takes a Slack, GitHub or Linear message: "${id}" is a board message, which the thread answers`);
  const comment = prComments(item).find((c) => String(c.id) === id);
  if (!comment) fail(`no Slack or Linear message "${id}" on ${key} and no PR comment ${id} waits on it: item recommend takes the id its wait names`);
  return { source: 'github', url: comment.url, repo: comment.repo, pr: comment.pr, thread: comment.kind === 'review_comment' ? comment.in_reply_to ?? comment.id : null };
}

// `item recommend <task> <message id> --text|--file`: records words, the reply the orchestrator recommends to the owner
// for message id, and ends the message's wait as handling it does: a Slack message's no-reply mark, a PR comment off its
// queue; a Linear message's wait ends at the line itself. A second recommendation for the same message replaces the
// first. → {lines}
export async function recommendReply(site, key, messageId, words) {
  needSite(site);
  const id = String(messageId);
  const reply = messageText(words);
  // The owner copies it to where the message was written, off the board.
  await refuseCites(site, [reply]);
  const { source: file, itemFile, item } = await loadItem(site, key);
  const at = new Date().toISOString();
  const rec = { id: `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, at, message: id, ...await sourceOf(site, key, item, id) };
  if (rec.source === 'slack') item.no_reply = { ...item.no_reply, [id]: at };
  if (rec.source === 'github') {
    const kept = prComments(item).filter((c) => String(c.id) !== id);
    if (kept.length) item.pr_comments = kept; else delete item.pr_comments;
  }
  item.recommends = [...(item.recommends || []).filter((r) => r.message !== id), rec];
  await writeJSON(file.file, itemFile);
  await appendThreadLine(threadFile(site, key), { ts: at, who: 'claude', text: reply, recommend: { id: rec.id, source: rec.source, url: rec.url } });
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

async function takeOff(site, key, gone) {
  const { source, itemFile, item } = await loadItem(site, key);
  const kept = (item.recommends || []).filter((r) => !gone.some((g) => g.id === r.id));
  if (kept.length) item.recommends = kept; else delete item.recommends;
  await writeJSON(source.file, itemFile);
}

// The hub's read of the owner's own message heard on card key clears each recommendation it answers, with a grey line
// for each.
export async function clearRecommends(site, key, heard) {
  const gone = ((await loadItem(site, key)).item.recommends || []).filter((r) => answers(heard, r));
  if (!gone.length) return;
  await takeOff(site, key, gone);
  for (const r of gone) await appendCommand(site, key, { command: 'recommend-cleared', text: `${respondLabel(r)} cleared: you answered there` });
}

// The page's event for the owner's Dismiss (server.mjs).
export const RECOMMEND_DISMISS = 'recommend-dismiss';
// The owner's Dismiss on the card's Action needed: recommendation id needs no answer.
export async function dismissRecommend(site, key, id, { sendId } = {}) {
  const r = ((await loadItem(site, key)).item.recommends || []).find((x) => x.id === id) || fail(`no recommended reply ${id} waits on ${key}`);
  await takeOff(site, key, [r]);
  await appendCommand(site, key, { who: 'love', command: 'recommend-dismissed', text: `Dismissed ${respondLabel(r)}`, sendId });
}
