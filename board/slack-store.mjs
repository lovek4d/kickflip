// Slack, from the board's side: each PR's link and reactions, each reviewer's day thread and digest, the Slack threads
// a board's tasks were filed from, and the orchestrator's `slack` commands. The hub sends what these owe through Claude's
// Slack connector (hub/slack-out.mjs) and records each send here. Its files are written through files.mjs.
import fs from 'node:fs/promises';
import path from 'node:path';
import { githubStateFile, appendEvent } from '../hub/boards.mjs';
import { routeRecord } from '../hub/routes.mjs';
import { ticketBadge } from '../tickets/tickets.mjs';
import { boardConfig, editJSON, itemSources, readEvents, readJSON } from './files.mjs';
import { prSize } from '../hub/pr-report.mjs';
import { cardPRs, ghOf, parsePRRef, prKeyOf, prURL, storedPRs } from '../shared/card-prs.mjs';
import { reviewersOn, reviewTime } from './review.mjs';
import { pickedReviewers, readReviewerList, sameName } from '../shared/reviewer-list.mjs';
import { readiness } from '../hub/readiness.mjs';
import { readSlack, SLACK_OFF, slackDay, slackMarkdown, slackOn } from '../hub/slack.mjs';
import { queueSlack } from '../hub/slack-queue.mjs';
import { namesKickflip } from '../hub/codeword.mjs';
import { BoardError, domId, needSite, text } from './checks.mjs';
import { sureRead } from '../shared/sure-read.mjs';
import { handedSlackThreads, isSlackAsk, slackThreadId, slackThreadsFile } from './slack-handed.mjs';
import { addItem, appendMessage, askTaskOf, readArchive } from './cards.mjs';
import { isOver } from './is-over.mjs';
import { builtBoard, builtCards } from './snapshot.mjs';
import { boardRepoOf, boardTarget, settingsOf, storedTickets } from './settings.mjs';

const fail = (msg) => { throw new BoardError(msg); };
// Refuses words for Slack while it is off, which would sit in the queue unposted
// ([Linear and Slack start off](../docs/adr/2026-12-22-1212-linear-and-slack-start-off.md)).
export const needSlack = () => { if (!slackOn()) fail(`${SLACK_OFF}, so nothing was queued`); };
// The reviewers with a Slack member, the ones PR links, digests and day threads go to: (item) → that card's (review.mjs
// reviewersOn).
function slackReviewers(cfg) {
  const list = readReviewerList();
  const picked = pickedReviewers(cfg, list);
  return (item) => reviewersOn(item, picked, list).reviewers.filter((r) => r.slack_user);
}

// docs/adr/2026-11-07-0300-slack-sends-hang-off-prs-and-go-out-from-the-hub-tick.md,
// docs/adr/2026-11-11-1600-review-posts-go-into-one-day-thread-per-board.md,
// docs/adr/2026-11-12-0044-a-day-thread-carries-only-each-prs-link.md
// data/pr-slack.json {<owner/repo#n>: {links: {<reviewer>: {channel, thread_ts, ts, reactions}},
// replies: [{id, text, to: {<reviewer>: {channel?, ts, reactions}}}]}}: each PR's Slack messages, apart from the cards
// that hold it. Every reviewer of a PR has their own link message, in the owner's DM with them: a reply in that day's
// thread when it has thread_ts, else posted top-level before the day threads; the digest's reply for the PR is its link
// when the link hadn't gone. replies are the PR's other messages already posted, which get the link's reactions: a
// later day's digest reply (id digest-<date>), and the bumps sent before they stopped; one never posted is never sent. A message carries ts once posted, and posting_at while its post is out
// or after its ts couldn't be recorded; either way it is never posted again. reactions are the ones the hub added,
// [{kind, name}], the PR state and the emoji.
// state is the words of the state line an earlier build put in the message, until an edit takes it out.
const prSlackFile = (site) => path.join(needSite(site), 'data', 'pr-slack.json');
export const readPRSlack = (site) => readJSON(prSlackFile(site), {});
const held = (message) => Boolean(message?.ts || message?.posting_at);
// Whether a reviewer is owed a PR's link: it reads open and out of draft (gh is ghOf's), and its link isn't held.
const linkOwed = (gh, record, pr, name) => gh?.state === 'OPEN' && !gh.isDraft && !held(record[pr]?.links?.[name]);

// Posts one Slack message at most once. find(file's object) → the message's record. It is marked posting, posted, then
// given its ts. A post that throws is unmarked, to go again next poll; a ts that can't be recorded leaves it marked.
async function postOnce(file, find, post) {
  await editJSON(file, (all) => {
    const message = find(all);
    if (held(message)) fail('that Slack message has already gone out');
    message.posting_at = new Date().toISOString();
  });
  let ts;
  try { ts = await post(); } catch (e) {
    await editJSON(file, (all) => { delete find(all).posting_at; });
    throw e;
  }
  try {
    await editJSON(file, (all) => { const message = find(all); message.ts = ts; delete message.posting_at; });
  } catch (e) { fail(`posted, but its record failed, so it won't go again: ${e.message}`); }
  return ts;
}

// due: one of reviewDue's links; thread: the reviewer's day thread {channel, ts}; post() → ts.
export const postLink = (site, due, thread, post) => postOnce(prSlackFile(site), (all) => {
  const rec = all[due.pr] ||= { links: {}, replies: [] };
  return Object.assign(rec.links[due.reviewer] ||= { reactions: [] }, { channel: thread.channel, thread_ts: thread.ts });
}, post);
// The message one of reviewDue's reactions is for. due.reply is the reply's index in the PR's replies, and
// absent for the reviewer's link; a due whose message isn't there is a bug.
function dueMessage(all, due) {
  const rec = all[due.pr];
  return (due.reply === undefined ? rec?.links[due.reviewer] : rec?.replies[due.reply]?.to[due.reviewer])
    || fail(`no recorded Slack message for ${due.reviewer} on ${due.pr}${due.reply === undefined ? '' : ` reply ${due.reply}`}`);
}
// due: one of reviewDue's reactions, once Slack has added it.
export const recordReaction = (site, due) => editJSON(prSlackFile(site), (all) => {
  const message = dueMessage(all, due);
  message.reactions = [...reactionsOf(message).filter((r) => r.name !== due.emoji), { kind: due.kind, name: due.emoji }];
});

// [Each hub keeps one reviewer list that boards pick from](../docs/adr/2026-12-17-1337-each-hub-keeps-one-reviewer-list-that-boards-pick-from.md)
// A reviewer renamed on the hub's list keeps their PR links, replies and day threads, which key on their name, under
// the new one, so none is sent again.
export async function renameReviewer(site, from, to) {
  const move = (byName) => { if (byName && Object.hasOwn(byName, from)) { byName[to] = byName[from]; delete byName[from]; } };
  await editJSON(prSlackFile(site), (all) => {
    for (const rec of Object.values(all)) { move(rec.links); for (const reply of rec.replies || []) move(reply.to); }
  });
  await editJSON(digestFile(site), (all) => { for (const d of all.digests || []) if (d.reviewer === from) d.reviewer = to; });
}

// docs/adr/2026-12-04-0800-slack-goes-through-claudes-slack-connector-once-a-minute.md
// docs/adr/2026-12-16-2200-a-prs-slack-message-is-a-markdown-quote.md
// A PR's message in a day thread, the one PR message format every sender uses (the first-day link, each digest reply):
// one Markdown quote, so Slack draws its grey bar, a line each in this order: the card's ticket id linking its issue
// (none without a ticket), the PR's title in bold linking the PR, then in italics “+N/-M · K files · <risk> risk”, the
// size from GitHub and the card's risk (each part left out without it), and from two days old “(N days old)”. No
// sign-off follows: code alone writes it.
// ticket: ticketBadge's {id, url}; old: whole days since the PR's first link to that reviewer, when over two. → {text}
export function prLink(pr, gh, item, { ticket, old } = {}) {
  const [repo, number] = pr.split('#');
  const title = String(gh.title || item.title || '').replace(/[[\]<>*]/g, '');
  const size = Number.isInteger(gh.additions) ? [`+${gh.additions}/-${gh.deletions}`, `${gh.files} file${gh.files === 1 ? '' : 's'}`] : [];
  const facts = [[...size, item.risk && `${item.risk} risk`].filter(Boolean).join(' · '), old && `(${old} days old)`].filter(Boolean).join(' ');
  return { text: [ticket && `[${ticket.id}](${ticket.url})`, `**[${title}](${prURL({ repo, number })})**`, facts && `_${facts}_`].filter(Boolean).map((line) => `> ${line}`).join('\n') };
}
// docs/adr/2026-11-18-0434-a-prs-state-is-reactions-again-and-the-signature-is-picked.md
// The state a PR's message to the reviewer whose github login is github is reacted to with: merged, closed, or approved
// once it is approved (approved below) or that reviewer approved it; null while it is open and none of those.
function prKind(gh, github) {
  if (gh.state === 'MERGED') return 'merged';
  if (gh.state === 'CLOSED') return 'closed';
  return approved(gh) || (github && gh.reviews?.[github] === 'APPROVED') ? 'approved' : null;
}
// [A task's merge mark owes a PR's merged reaction for a week](../docs/adr/2026-12-29-1310-a-tasks-merge-mark-owes-a-prs-merged-reaction-for-a-week.md)
// Whether the merge mark of a task's PR is recent enough to owe a reaction; one with no time it can be read by is not.
const freshMark = (p, now) => now - Date.parse(p.merged_at) <= 7 * 86400000;
// The reactions the hub added to a recorded message, [{kind, name}].
const reactionsOf = (message) => message.reactions || [];
// A card's ticket for its PR's message, null without one.
const ticketOfCard = (cfg, item, repo) => (cfg.tickets ? ticketBadge(storedTickets(cfg.tickets), item.ticket, { repo }) : null);
// docs/adr/2026-11-12-1400-a-chip-per-pr-reviewer-and-git-approved-waits-for-githubs-decision.md: a PR is approved on
// GitHub's review decision, which counts a code owner's approval when the branch asks for one; on a branch that asks
// for no review (no decision) any human approval does (hub/pr-report.mjs leaves a bot's out of `approved`). The digest,
// and the approved reaction both ask this one test.
// A reviewer's digest holds a PR while GitHub still needs an approval for it (its decision is neither APPROVED nor empty,
// as on a branch that asks for no review) and that reviewer, by their github login, has not approved it themselves; the
// approval of a bot or another person takes it out of nobody else's digest.
const waitsOn = (gh, github) => Boolean(gh.reviewDecision) && gh.reviewDecision !== 'APPROVED' && !(github && gh.reviews?.[github] === 'APPROVED');
const approved = (gh) => (gh?.reviewDecision ? gh.reviewDecision === 'APPROVED' : Boolean(gh?.approved));

// docs/adr/2026-11-03-0003-the-board-records-what-it-knows-and-commands-make-the-rule-calls.md
// Each Slack send still owed, from local state with no GitHub call; the hub sends them each poll.
// date: the Slack day, whose thread a link goes in. links: a fresh link to each reviewer of a card's PR that reads open
// and out of draft, once per PR. reactions: on each posted link and reply to a reviewer of a card's PR,
// the reaction of the state the PR is in now (prKind) once; the connector can't remove one, so an earlier state's stays
// beside it. A PR's state is the hub's last read through the card's PR (card-prs.mjs ghOf), so one a card marked merged
// reads merged: the hub stops reading a PR once it is marked, even when its task is reopened
// ([A reopened task's merged PR is in no digest](../docs/adr/2026-12-30-2150-a-reopened-tasks-merged-pr-is-in-no-digest.md)).
// Reactions count only a mark of the last week, an archived card's too.
// A PR the hub holds no state for is left as it is. digest: reviewDigest's answer while one is due, else
// null. emojis() → {<state kind>: emoji name}, the hub's (hub/slack.mjs prEmojis). While Slack isn't ready → waiting
// and nothing owed.
export async function reviewDue(site, options) {
  needSite(site);
  const waiting = await readiness.waiting('slack');
  if (waiting) return { waiting, links: [], reactions: [], digest: null };
  const cfg = await boardConfig(site);
  const cache = await readJSON(githubStateFile(), {});
  const record = await readPRSlack(site);
  const links = [];
  // A blocked card's review links wait for its block's end
  // (docs/adr/2026-11-24-0100-a-block-holds-every-transition-and-its-end-moves-the-card-or-opens-a-wait.md).
  const built = await builtCards(site);
  // Each PR's first card with its ticket, the reviewers of every card holding it, and a fresh merge mark one has.
  const cards = new Map();
  const reviewersOf = slackReviewers(cfg);
  const now = options?.now ?? new Date();
  // The archived cards whose reactions may still be owed; each is Done, so none is owed a link.
  const archived = (await readArchive(site)).filter((a) => storedPRs(a.item).some((p) => freshMark(p, now)));
  for (const source of await itemSources(site)) {
    const itemFile = await readJSON(source.file, {});
    for (const item of [...(itemFile.items || []), ...archived.filter((a) => a.file === source.slug).map((a) => a.item)]) {
      const people = reviewersOf(item);
      const ticket = ticketOfCard(cfg, item, boardRepoOf(site, itemFile));
      for (const p of cardPRs(item, boardRepoOf(site, itemFile))) {
        const pr = prKeyOf(p);
        if (!cards.has(pr)) cards.set(pr, { item, ticket, people: [] });
        const card = cards.get(pr);
        card.people.push(...people.filter((r) => !card.people.some((q) => q.name === r.name)));
        if (freshMark(p, now)) card.merge = p;
        if (item.lane === 'done' || built.get(`${source.slug}/${item.id}`)?.blocked) continue;
        const gh = ghOf(p, routeRecord(cache.prs, pr));
        for (const r of people) {
          if (!linkOwed(gh, record, pr, r.name) || links.some((l) => l.pr === pr && l.reviewer === r.name)) continue;
          links.push({ pr, key: `${source.slug}/${item.id}`, reviewer: r.name, slack_user: r.slack_user, ...prLink(pr, gh, item, { ticket }) });
        }
      }
    }
  }
  const reactions = [];
  for (const [pr, rec] of Object.entries(record)) {
    const card = cards.get(pr);
    const gh = ghOf(card?.merge || {}, routeRecord(cache.prs, pr));
    if (!gh || !card) continue;
    const follow = (name, message, reply) => {
      const person = card.people.find((r) => r.name === name);
      if (!message.ts || !person) return;
      const at = { pr, reviewer: name, ...(reply === undefined ? {} : { reply }), channel: message.channel || rec.links[name].channel, ts: message.ts };
      const kind = prKind(gh, person.github);
      if (kind && !reactionsOf(message).some((r) => r.kind === kind)) reactions.push({ ...at, kind });
    };
    for (const [name, link] of Object.entries(rec.links)) follow(name, link);
    rec.replies.forEach((reply, at) => { for (const [name, sent] of Object.entries(reply.to)) follow(name, sent, at); });
  }
  const emojis = reactions.length && options?.emojis ? await options.emojis() : {};
  for (const r of reactions) r.emoji = emojis[r.kind];
  const digest = await reviewDigest(site, options);
  return { date: slackDay(options?.now).date, links, reactions, digest: digest.due ? digest : null };
}

const digestFile = (site) => path.join(needSite(site), 'data', 'review-digests.json');

// Each reviewer's PRs that read (ghOf) open, out of draft and not approved (failing checks included), one item per PR
// with its digest reply's message, the PR's bar (prLink) with its age for a link over two days old.
// data/review-digests.json {digests: [{date, reviewer, channel, ts, heard?, replies?: [{pr, text, attachments, ts}]}]} holds
// each reviewer's thread for each day, posted as postOnce posts: ts is its opener, the digest's header or the header
// line an earlier build posted, and replies are the digest's. heard is the newest message in the thread the hub has
// read (docs/adr/2026-11-12-0000-reviewers-ask-the-board-in-the-day-thread.md). The day's digest opens each reviewer's
// day thread (docs/adr/2026-11-14-0449-one-digest-opens-each-day-thread.md): it is owed from the hub's review digest time on a weekday
// in the Slack timezone (hub/slack.mjs slackDay), however late the hub gets to it that day, when a PR waiting on the
// reviewer is new since their last digest, and any day a link is owed to a reviewer whose thread is not open yet
// (linked); until every message of it is posted.
export async function reviewDigest(site, { now = new Date() } = {}) {
  needSite(site);
  const cfg = await boardConfig(site);
  const cache = await readJSON(githubStateFile(), {});
  const record = await readPRSlack(site);
  const reviewersOf = slackReviewers(cfg);
  const reviewers = new Map();
  const digestFor = (r) => {
    if (!reviewers.has(r.name)) reviewers.set(r.name, { name: r.name, slack_user: r.slack_user, dm: r.dm, items: [] });
    return reviewers.get(r.name);
  };
  // In the order of the hub's list; one with nothing to read and nothing sent drops out below.
  readReviewerList().forEach(digestFor);
  for (const source of await itemSources(site)) {
    const itemFile = await readJSON(source.file, {});
    for (const item of itemFile.items || []) {
      if (item.lane === 'done') continue;
      const key = `${source.slug}/${item.id}`;
      const prs = cardPRs(item, boardRepoOf(site, itemFile));
      const people = reviewersOf(item);
      // When the card went into review, as the In review lane's time line reads it (domain.mjs reviewSince): its first link sent to any reviewer.
      const sentAt = prs.flatMap((p) => Object.values(record[prKeyOf(p)]?.links || {})).map((l) => reviewTime(l.ts)).filter(Boolean).sort()[0];
      const since = item.review_since || sentAt || item.merge_ready?.at || item.pushed?.at || item.created || '';
      for (const p of prs) {
        const pr = prKeyOf(p);
        const gh = ghOf(p, routeRecord(cache.prs, pr));
        for (const r of people) if (linkOwed(gh, record, pr, r.name)) digestFor(r).linked = true;
        if (gh?.state !== 'OPEN' || gh.isDraft) continue;
        for (const r of people) {
          if (!waitsOn(gh, r.github)) continue;
          const ts = record[pr]?.links?.[r.name]?.ts || null;
          const age = ts ? (now.getTime() - Number(ts) * 1000) / 86400000 : null;
          const old = age > 2 ? Math.floor(age) : null;
          digestFor(r).items.push({ since, key, pr, title: item.title, url: prURL(p), sent_ts: ts, ...(old ? { days_old: old } : {}),
            message: prLink(pr, gh, item, { ticket: ticketOfCard(cfg, item, boardRepoOf(site, itemFile)), old }) });
        }
      }
    }
  }
  const { date, open } = slackDay(now);
  const digests = (await readJSON(digestFile(site), {})).digests || [];
  const today = digests.filter((d) => d.date === date);
  // [A weekday digest goes only when it carries a new PR](../docs/adr/2026-12-21-1115-a-weekday-digest-goes-only-when-it-carries-a-new-pr.md)
  const hasNewPR = (r) => {
    const carried = new Set(lastDigest(digests, r.name, date)?.replies.filter(held).map((reply) => reply.pr));
    return r.items.some((item) => !carried.has(item.pr));
  };
  const waiting = await readiness.waiting('slack');
  for (const sent of today) if (!reviewers.has(sent.reviewer)) reviewers.set(sent.reviewer, { name: sent.reviewer, items: [] });
  for (const r of reviewers.values()) {
    r.items.sort((a, b) => (a.since ? 0 : 1) - (b.since ? 0 : 1) || a.since.localeCompare(b.since));
    for (const item of r.items) delete item.since;
  }
  const list = [...reviewers.values()].map((r) => {
    const sent = today.find((d) => d.reviewer === r.name);
    const owed = sent?.replies ? !sent.posting_at && (!sent.ts || sent.replies.some((reply) => !held(reply)))
      : !sent?.posting_at && ((open && hasNewPR(r)) || (!sent?.ts && Boolean(r.linked)));
    return { ...r, owed, ...(sent ? { sent } : {}) };
  }).filter((r) => r.items.length || r.sent || r.owed);
  return { date, due: !waiting && list.some((r) => r.owed), ...(waiting ? { waiting } : {}), reviewers: list };
}

// The digest's top line: “<board title> Digest”, with no count, which the connector couldn't keep up to date.
const digestHeader = (title) => `${title} Digest`;

const dayEntry = (date, name) => (all) => (all.digests || []).find((d) => d.date === date && d.reviewer === name);
// The hub hears a day thread for HEARD_DAYS days, the day it opens included.
const HEARD_DAYS = 7;
const heardOn = (thread, date) => (Date.parse(date) - Date.parse(thread.date)) / 86400000 < HEARD_DAYS;
// The reviewer's newest entry before date that holds a digest.
const lastDigest = (digests, name, date) => digests.filter((d) => d.reviewer === name && d.replies && d.date < date)
  .sort((a, b) => a.date.localeCompare(b.date)).at(-1);
// The reviewer's entry for date, added when there is none; the file keeps the entries of the days still heard, and each
// reviewer's last digest.
function addDayEntry(all, date, name, fields) {
  if (dayEntry(date, name)(all)) return;
  const kept = (all.digests || []).filter((d, _, digests) => heardOn(d, date) || d === lastDigest(digests, d.reviewer, date));
  all.digests = [...kept, { date, reviewer: name, ...fields }];
  delete all.last_date;
}

// docs/adr/2026-11-12-0000-reviewers-ask-the-board-in-the-day-thread.md
// The day threads the hub still hears on now's Slack day: those opened in the last HEARD_DAYS days.
// → [{date, reviewer, channel, ts, heard?}]
export async function heardThreads(site, now = new Date()) {
  const { date } = slackDay(now);
  return ((await readJSON(digestFile(site), {})).digests || []).filter((d) => d.ts && heardOn(d, date));
}
// Records ts as the newest message the hub has read in thread.
export const markHeard = (site, thread, ts) => editJSON(digestFile(site), (all) => { dayEntry(thread.date, thread.reviewer)(all).heard = ts; });
// docs/adr/2026-11-15-1530-later-replies-in-a-slack-filed-tasks-thread-land-on-the-task.md
// data/slack-threads.json {threads: {"<channel>:<thread_ts>": ts}}: the newest reply the hub has read in each Slack
// thread a task was filed from.
// The Slack threads this board's tasks follow: each ask routed from a Slack DM whose card is not Done, as
// {key, channel, thread_ts, ts, by, link, heard}: routed.slack, the message's sender and permalink, and heard, the
// newest reply read, else the message's ts, since the replies up to it were its words. A thread is followed once, by
// the first such ask that names it, so each reply is copied to one task once however many asks name the thread.
export async function followedSlackThreads(site) {
  const { threads: heard = {}, handed = {} } = await readJSON(slackThreadsFile(site), {});
  const asks = (await readEvents(site)).filter((e) => isSlackAsk(e) && !handed[e.id]);
  if (!asks.length) return [];
  const out = [];
  for (const e of asks) {
    const card = await askTaskOf(site, e.id);
    if (!card || isOver(card.item)) continue;
    const { slack, by, link } = e.data.routed;
    if (out.some((t) => slackThreadId(t) === slackThreadId(slack))) continue;
    out.push({ key: card.key, ...slack, by, link, heard: heard[slackThreadId(slack)] || slack.ts });
  }
  return out;
}
// docs/adr/2026-12-10-1915-a-reply-that-cant-post-to-its-outside-thread-is-refused.md
// The Slack threads and permalinks this board's asks were filed from, whatever their tasks became, every day kept: the
// matches intake never files again (hub/slack-intake.mjs fileSlackAsks).
export async function filedSlackAsks(site) {
  const asks = (await readEvents(site)).filter((e) => e.kind === 'ask' && e.data?.routed?.via === 'slack' && e.data.routed.slack);
  return asks.flatMap((e) => [slackThreadId(e.data.routed.slack), e.data.routed.link].filter(Boolean));
}
// Records ts as the newest reply the hub has read in thread, one of followedSlackThreads.
export const markSlackThreadHeard = (site, thread, ts) => editJSON(slackThreadsFile(site), (all) => { all.threads = { ...all.threads, [slackThreadId(thread)]: ts }; });
// docs/adr/2026-11-16-1700-replies-to-a-slack-message-post-into-its-slack-thread.md
// slack-threads.json's replies {"<reply file name>": {key, ts?}}, in the order written: each reply to post, with the ts
// Slack gave it once posted. A failed post's line is the seam's (outside-posts.mjs recordPost).
// thread, {channel, thread_ts}, is the Slack thread of the message it answers; none means the task's own ask's.
export const queueSlackReply = (site, key, name, thread) => editJSON(slackThreadsFile(site), (all) => { all.replies = { ...all.replies, [name]: { key, ...(thread ? { thread } : {}) } }; });
// docs/adr/2026-11-28-1200-only-an-open-question-reaches-the-slack-requester.md
// Whether a Slack-filed card waits on the owner as its requester sees it, in its messages' ✋: only while it has an open
// question. The owner's own steps (a close or Start mark, Merge, Run script, a stall) stay on the board.
const waitsOnOwner = (card) => card.questions?.open > 0;
// What the hub posts to each Slack-filed task's thread: [{key, channel, thread_ts, replies: [{name, text}]}],
// its replies not yet posted, one entry per task and thread however many of its asks name the thread, so each reply
// posts once. Where the task stands is the orchestrator's to tell, in its replies.
export async function slackOutbox(site) {
  const asks = (await readEvents(site)).filter((e) => e.kind === 'ask' && e.data?.routed?.via === 'slack' && e.data.routed.slack);
  if (!asks.length) return [];
  const { replies = {} } = await readJSON(slackThreadsFile(site), {});
  const out = [];
  for (const e of asks) {
    const card = await askTaskOf(site, e.id);
    if (!card) continue;
    const { channel, thread_ts } = e.data.routed.slack;
    const id = slackThreadId({ channel, thread_ts });
    if (out.some((t) => t.key === card.key && slackThreadId(t) === id)) continue;
    // A reply goes to the thread it names, else to the task's own ask's thread.
    const owed = await Promise.all(Object.entries(replies).filter(([, r]) => r.key === card.key && !r.ts && (r.thread ? slackThreadId(r.thread) === id : !card.folded))
      .map(async ([name]) => ({ name, text: await fs.readFile(path.join(site, 'data', 'replies', `${name}.md`), 'utf8') })));
    if (owed.length) out.push({ key: card.key, channel, thread_ts, replies: owed });
  }
  return out;
}
// Records a reply of slackOutbox's, by its name, posted with ts, the ts Slack gave it.
export const markSlackPost = (site, reply, ts) => editJSON(slackThreadsFile(site), (all) => {
  all.replies = { ...all.replies, [reply]: { ...all.replies?.[reply], ts } };
});

// docs/adr/2026-11-23-0010-a-slack-message-on-a-task-shows-where-it-stands-as-one-reaction.md
// slack-threads.json's reactions {"<channel>:<ts>": [{kind, name}]}: the status reactions the hub put on each Slack
// message on a task, the status kind and the emoji. A message is tracked from the first poll that sees its task open,
// holding then the 👀 intake put on an ask's own message (routed.slack.reacted, else eyes, an earlier intake's).
// Where a Slack message on a task stands: done once its task is Done or a reply to it has posted to Slack; thinking
// while the orchestrator works on it (listening) or its reply waits to post; waiting while it is owed its reply and the
// task has an open question (waitsOnOwner); else received, a message marked no-reply too
// (docs/adr/2026-11-24-2300-every-slack-message-on-a-task-waits-on-a-reply.md).
function messageStatus(m, { posted, owner, listening }) {
  if (m.state === 'replied') return posted ? 'done' : 'thinking';
  if (m.state === 'working' && listening) return 'thinking';
  return m.state !== 'answered' && owner ? 'waiting' : 'received';
}
// The status reactions owed to each Slack message on this board's tasks, which the hub sends each poll: the asks routed
// from Slack, and the Slack replies copied onto their tasks as item-messages. Each message has one status reaction,
// emojis[status] ({received, thinking, waiting, done} → emoji name), added once; the connector can't remove one, so
// the ones it had stay beside it. listening() says whether the board's session hears its events, asked only while a
// task is open. Records each message first seen while its task is open. → [{key, channel, ts, kind, emoji}]
export async function slackStatusDue(site, { emojis, listening }) {
  const events = await readEvents(site);
  const { replies = {}, reactions = {}, handed = {} } = await readJSON(slackThreadsFile(site), {});
  const asks = events.filter((e) => isSlackAsk(e) && !handed[e.id]);
  if (!asks.length) return [];
  const gone = await handedSlackThreads(site);
  const tasks = new Map();
  for (const e of asks) {
    const card = await askTaskOf(site, e.id);
    if (!card) continue;
    const { channel, ts, reacted = 'eyes' } = e.data.routed.slack;
    const task = tasks.get(card.key) || tasks.set(card.key, { done: isOver(card.item), messages: [] }).get(card.key);
    task.messages.push({ id: e.id, channel, ts, had: [{ kind: 'received', name: reacted }] });
  }
  for (const e of events) {
    const [via, channel, ts] = String(e.data?.sendId || '').split(':');
    if (e.kind === 'item-message' && via === 'slack' && tasks.has(e.data.key) && !(e.data.slack?.thread && gone[slackThreadId(e.data.slack.thread)])) tasks.get(e.data.key).messages.push({ id: e.id, channel, ts, had: [] });
  }
  const posted = (id) => Object.entries(replies).some(([name, r]) => r.ts && (name === id || name.startsWith(`${id}~`)));
  const out = [];
  const seen = [];
  let built, hears;
  for (const [key, task] of tasks) {
    for (const m of task.messages) {
      const id = `${m.channel}:${m.ts}`;
      if (!reactions[id] && task.done) continue;
      if (!reactions[id]) seen.push([id, m.had]);
      let status = 'done';
      if (!task.done) {
        built ??= await builtBoard(site);
        const shown = built.threadViews[key]?.find((x) => x.eventId === m.id);
        if (!shown) continue;
        hears ??= await listening();
        status = messageStatus(shown, { posted: posted(m.id), owner: waitsOnOwner(built.items.find((i) => i.key === key)), listening: hears });
      }
      const emoji = emojis[status];
      const had = reactions[id] || m.had;
      if (!had.some((r) => r.name === emoji)) out.push({ key, channel: m.channel, ts: m.ts, kind: status, emoji });
    }
  }
  if (seen.length) await editJSON(slackThreadsFile(site), (all) => { all.reactions = { ...Object.fromEntries(seen), ...all.reactions }; });
  return out;
}
// Records one of slackStatusDue's reactions, once Slack has added it.
export const recordSlackStatus = (site, due) => editJSON(slackThreadsFile(site), (all) => {
  const id = `${due.channel}:${due.ts}`;
  all.reactions = { ...all.reactions, [id]: [...(all.reactions?.[id] || []).filter((r) => r.name !== due.emoji), { kind: due.kind, name: due.emoji }] };
});
// What the orchestrator posts in a day thread: its words, at most WORDS_LIMIT characters; the hub signs them off.
const WORDS_LIMIT = 250;
export function orchestratorWords(words) {
  const body = text(words, '--text');
  if (body.length > WORDS_LIMIT) fail(`--text runs to ${body.length} characters, past the orchestrator's ${WORDS_LIMIT}: keep it brief`);
  return body;
}

// A slack-question event: {id, data: {reviewer, channel, thread_ts, ts, from: reviewer|owner, answer, name?, text?}},
// name and text as the hub heard them.
async function slackQuestions(site) {
  return (await readEvents(needSite(site))).filter((x) => x.kind === 'slack-question');
}
async function slackQuestion(site, eventId) {
  domId(eventId, 'the event id');
  return (await slackQuestions(site)).find((x) => x.id === eventId)?.data || fail(`no slack-question "${eventId}" in this site's data/events.jsonl`);
}
// docs/adr/2026-11-15-1200-an-event-with-no-task-waits-on-the-orchestrator-until-acted-on.md: a slack-handled {id, by}
// event, record-only, ends the orchestrator's wait on slack-question id (domain.mjs eventWaits); by is the command.
const slackHandled = (site, id, by) => appendEvent(boardTarget(site), 'slack-handled', { id, by });

// docs/adr/2026-12-04-0800-slack-goes-through-claudes-slack-connector-once-a-minute.md
// `slack thread`: what the hub heard in the event's day thread, one message a line and continued lines indented, each
// named you (the owner) or the reviewer, the event's marked; → marks the event's message. No session reads Slack.
export async function slackThread(site, eventId) {
  const q = await slackQuestion(site, eventId);
  const heard = (await slackQuestions(site)).filter((e) => e.data.channel === q.channel && e.data.thread_ts === q.thread_ts);
  const lines = heard.flatMap((e) => {
    const [first = '', ...rest] = String(e.data.text ?? '(its words came before the hub kept them)').split('\n');
    return [`${e.data.ts === q.ts ? '→ ' : ''}${e.data.from === 'owner' ? 'you' : q.reviewer}: ${first}`, ...rest.map((l) => `    ${l}`)];
  });
  // A message that expects no reply is acted on once read.
  if (!q.answer) await slackHandled(site, eventId, 'thread');
  return { lines };
}

// `slack skip`: a slack-question that needs no answer, such as a thanks, recorded handled with nothing posted. Given an
// owed send's id, as slack owed prints it, gives that send up instead (hub/slack-out.mjs skipSend).
export async function slackSkip(site, eventId) {
  if (/^(q-|(reply|status|react|link|digest):)/.test(eventId)) {
    const { skipSend } = await import('../hub/slack-out.mjs');
    return { lines: [`dropped ${await skipSend(eventId).catch((e) => fail(e.message))}; it won’t be sent`] };
  }
  const q = await slackQuestion(site, eventId);
  await slackHandled(site, eventId, 'skip');
  return { lines: [`no reply to ${q.reviewer}'s day thread`] };
}

// `slack answer`: the answer queued for the hub, which posts it signed off as a reply in the event's day thread on its
// next Slack call. Refuses a message that names no kickflip, anyone's, and words past WORDS_LIMIT
// ([Every message wakes the orchestrator; only a kickflip message gets LLM words back](../docs/adr/2026-12-08-2304-every-message-wakes-the-orchestrator-and-only-a-kickflip-message-gets-llm-words-back.md)).
export async function slackAnswer(site, eventId, words) {
  const q = await slackQuestion(site, eventId);
  if (!namesKickflip(q.text)) fail(`slack answer posts words back only to a message that names kickflip; ${q.from === 'owner' ? "the owner's message" : `${q.reviewer}'s`} names none: act on it (slack task for a request for work) or slack skip it instead`);
  const message = orchestratorWords(words);
  needSlack();
  await queueSlack({ what: `an answer in ${q.reviewer}'s day thread`, channel: q.channel, thread_ts: q.thread_ts, text: slackMarkdown(message) });
  await slackHandled(site, eventId, 'answer');
  return { lines: [`queued the answer for ${q.reviewer}'s day thread; the hub posts it within a minute`] };
}

// The reviewer on Slack called name or whose Slack user is name, a leading @ ignored: one the board picks, or one on any
// of its cards, only those holding the PR pr when given.
async function reviewerNamed(site, name, pr) {
  const cfg = await boardConfig(site);
  const list = readReviewerList();
  const ids = new Set(pickedReviewers(cfg, list).map((r) => r.id));
  for (const source of await itemSources(site)) {
    const itemFile = await readJSON(source.file, {});
    for (const item of itemFile.items || []) {
      if (!pr || cardPRs(item, boardRepoOf(site, itemFile)).some((p) => prKeyOf(p) === pr)) for (const id of item.extra_reviewers || []) ids.add(id);
    }
  }
  const reviewers = list.filter((r) => r.slack_user && ids.has(r.id));
  const wanted = String(name).replace(/^@/, '');
  return reviewers.find((r) => sameName(r.name, wanted) || r.slack_user === wanted)
    || fail(`no reviewer "${name}" on this board; its reviewers are ${reviewers.map((r) => r.name).join(', ') || 'none'}`);
}
// Where a message the orchestrator queues for a reviewer goes: in their day thread for now's Slack day once it is open,
// else top-level in the owner's DM with them (their user id while the board knows no DM). → {channel, thread_ts?}
async function reviewerPlace(site, reviewer, now) {
  const thread = await dayThread(site, slackDay(now).date, reviewer.name);
  return thread ? { channel: thread.channel, thread_ts: thread.ts } : { channel: reviewer.dm || reviewer.slack_user };
}

// `slack say`: the words, signed off, queued for the hub's next Slack call to the reviewer (reviewerPlace). The owner's
// explicit ask is its only use (its help says so); a message in a thread is answered with slack answer. Refuses words past
// WORDS_LIMIT.
export async function slackSay(site, name, words, { now = new Date() } = {}) {
  needSite(site);
  const message = orchestratorWords(words);
  const reviewer = await reviewerNamed(site, name);
  needSlack();
  await queueSlack({ what: `the orchestrator's words to ${reviewer.name}`, ...(await reviewerPlace(site, reviewer, now)), text: slackMarkdown(message) });
  return { lines: [`queued for ${reviewer.name}; the hub posts it within a minute`] };
}

// `slack link`: a PR's message in the one PR layout (prLink), queued for the hub's next Slack call to the reviewer
// (reviewerPlace). The PR's link to them is marked posting at once, so reviewDue owes no second, and recorded with its
// ts once posted (recordQueuedLink), so the PR's reactions follow it. pr: owner/repo#n, a PR URL or a number in the
// board's repo. The size is the hub's last read of the PR, else from GitHub (readPR); the risk and ticket are the card's
// holding the PR, none without one.
/** @param {string} site @param {string} pr @param {string} to @param {{now?: Date, readPR?: any}} [options] */
export const slackLink = (site, pr, to, { now = new Date(), readPR = prSize } = {}) => sureRead('nothing was queued', async () => {
  needSite(site);
  const ref = parsePRRef(String(pr).replace(/^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)\/?$/, '$1#$2')) || fail(`"${pr}" is no PR: give owner/repo#n, a PR URL or a number in the board's repo`);
  const repo = ref.repo || boardRepoOf(site, {}) || fail(`"${pr}" names no repo and this board has none: give owner/repo#n`);
  const key = prKeyOf({ repo, number: ref.number });
  const reviewer = await reviewerNamed(site, to, key);
  if (held((await readPRSlack(site))[key]?.links?.[reviewer.name])) fail(`already sent ${key} to ${reviewer.name}`);
  needSlack();
  const cfg = await boardConfig(site);
  let card = {};
  let ticket = null;
  for (const source of await itemSources(site)) {
    const itemFile = await readJSON(source.file, {});
    const found = (itemFile.items || []).find((i) => cardPRs(i, boardRepoOf(site, itemFile)).some((p) => prKeyOf(p) === key));
    if (found) { card = found; ticket = ticketOfCard(cfg, found, boardRepoOf(site, itemFile)); }
  }
  let gh = routeRecord((await readJSON(githubStateFile(), {})).prs, key);
  if (!Number.isInteger(gh?.additions)) {
    try { gh = await readPR({ repo, pr: ref.number, login: settingsOf(cfg).github_login }); } catch (e) { fail(e.message); }
  }
  const place = await reviewerPlace(site, reviewer, now);
  await editJSON(prSlackFile(site), (all) => {
    const rec = all[key] ||= { links: {}, replies: [] };
    rec.links[reviewer.name] = { reactions: [], channel: place.channel, ...(place.thread_ts ? { thread_ts: place.thread_ts } : {}), posting_at: new Date().toISOString() };
  });
  await queueSlack({ what: `${key}'s link to ${reviewer.name}`, ...place, ...prLink(key, gh, card, { ticket }), signed: false, link: { site, pr: key, reviewer: reviewer.name } });
  return { lines: [`queued ${key} for ${reviewer.name}; the hub posts it within a minute`] };
});
// Records slack link's queued message as posted at channel and ts.
export const recordQueuedLink = ({ site, pr, reviewer }, { channel, ts }) => editJSON(prSlackFile(site), (all) => {
  const link = all[pr].links[reviewer];
  Object.assign(link, { channel, ts });
  delete link.posting_at;
});

// `slack task`: a request for work in a day thread, filed as a new card in item file `file`, in backlog, for the owner
// to review (docs/adr/2026-11-12-0500-a-new-task-is-a-conversation.md); never ready, so never a Quick build. The Slack
// message as the hub heard it is the card's first thread line, under its writer's name and linking to it when the
// Slack identity has the workspace's domain.
export async function slackTask(site, eventId, file, { title, notes, notesFrom, refs }) {
  const q = await slackQuestion(site, eventId);
  if (typeof q.text !== 'string') fail('the hub heard that Slack message before it kept its words; file the task with item add');
  const source = { kind: 'slack', by: q.from === 'owner' ? 'the owner' : q.reviewer, at: new Date(Number(q.ts) * 1000), words: q.text };
  const filed = await addItem(site, file, { title, notes, notesFrom, refs, phase: 'discussing', intake: true, source });
  const domain = readSlack().slack_domain;
  const link = domain ? `https://${domain}.slack.com/archives/${q.channel}/p${q.ts.replace('.', '')}?thread_ts=${q.thread_ts}&cid=${q.channel}` : undefined;
  await appendMessage(site, filed.key, { text: q.text, who: q.from === 'owner' ? 'love' : q.reviewer, via: 'slack', link });
  await slackHandled(site, eventId, 'task');
  return { ...filed, lines: [`filed ${filed.key} in backlog, for the owner's review`] };
}

// The reviewer's day thread for date, {channel, ts}, or null until its opener is posted.
export async function dayThread(site, date, name) {
  const opened = dayEntry(date, name)(await readJSON(digestFile(site), {}));
  return opened?.ts ? { channel: opened.channel, ts: opened.ts } : null;
}

// The sends that post a reviewer's owed digest for date, one of reviewDigest's reviewers, into channel: their DM, or
// their Slack user id while the board knows no DM. Opening the day's thread, it is the header, then one reply per PR,
// each the PR's message (prLink), and nothing mentions the reviewer; a thread an earlier build opened gets the replies
// alone. A digest already begun keeps the PRs it began with. → [{part: 'header' | the reply's index, channel,
// thread_ts?, text}], a reply with no thread_ts while the header is unposted: it replies to the header.
export async function digestSends(site, date, reviewer, channel) {
  const entry = dayEntry(date, reviewer.name);
  const { title } = await boardConfig(site);
  const sent = await editJSON(digestFile(site), (all) => {
    addDayEntry(all, date, reviewer.name, { channel });
    const opened = entry(all);
    opened.replies ||= reviewer.items.map((i) => ({ pr: i.pr, ...i.message }));
    return opened;
  });
  return [...(sent.ts ? [] : [{ part: 'header', channel: sent.channel, text: digestHeader(title) }]),
    ...sent.replies.flatMap((reply, i) => (held(reply) ? [] : [{ part: i, channel: sent.channel, ...(sent.ts ? { thread_ts: sent.ts } : {}), text: reply.text }]))];
}
// Records one of digestSends' posts, which Slack put at channel and ts. Each one-PR reply is recorded in the PR's
// messages as it posts, so a digest that went part way counts what went.
export async function recordDigestPost(site, date, name, part, { channel, ts }) {
  const sent = await editJSON(digestFile(site), (all) => {
    const opened = dayEntry(date, name)(all);
    opened.channel = channel;
    if (part === 'header') opened.ts = ts; else opened.replies[part].ts = ts;
    return opened;
  });
  const reply = part === 'header' ? null : sent.replies[part];
  if (reply?.pr) await recordDigestReply(site, date, name, { pr: reply.pr, text: reply.text, channel, thread_ts: sent.ts, ts });
}
// A digest reply is a message about its PR, so it gets the PR's reactions (the digest file keeps only the days still
// heard). To a reviewer the PR's link hasn't gone to, it is that link, and review due owes none; otherwise it joins the
// PR's posted replies, once.
const recordDigestReply = (site, date, name, { pr, text, channel, thread_ts, ts }) => editJSON(prSlackFile(site), (all) => {
  const rec = all[pr] ||= { links: {}, replies: [] };
  if (!held(rec.links[name])) {
    rec.links[name] = { reactions: [], ...rec.links[name], channel, thread_ts, ts };
    return;
  }
  if (rec.links[name].ts === ts) return;
  const id = `digest-${date}`;
  const bump = rec.replies.find((r) => r.id === id) || rec.replies[rec.replies.push({ id, text, to: {} }) - 1];
  bump.to[name] ||= { channel, ts, reactions: [] };
});
