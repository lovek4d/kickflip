// A task's PR comments: the report of a PR, the words Claude posts on one (`pr comment`, `pr reply`, `pr fixed`,
// `pr rereview`), and the queue of comments waiting on a card until answered or skipped (`pr skip`).
import { fail, needSite, text } from './checks.mjs';
import { PR_NOUNS, inThread, threadOf } from './pr-waits.mjs';
import { editItem } from './edit-item.mjs';
import { itemSources, boardConfig, readJSON } from './files.mjs';
import { settingsOf, boardRepoOf } from './settings.mjs';
import { recordPost } from './outside-posts.mjs';
import { fetchPR, reportOf, githubLogin, postToPR, CLAUDE_MARK, signed, marked, commitLink, commitOnPR } from '../hub/pr-report.mjs';
import { githubSignOffLine } from '../hub/slack.mjs';
import { cardPRs, hasPR, markedRead, parsePRRef, prComments, prNames, prRefOf } from '../shared/card-prs.mjs';
import { boardsOwnSince } from './after-approval.mjs';
import { loadToChange, appendStatus, readThreadLog, threadFile } from './cards.mjs';
import { readItem } from './done-archive.mjs';

// → one report per PR on the card, in its order, each naming its repo, its events every comment and review on the PR,
// so one that still waits is always among them.
export async function prReport(site, key) {
  const { itemFile, item } = await readItem(site, key);
  if (!hasPR(item)) fail(`${key} has no PR`);
  const prs = cardPRs(item, boardRepoOf(site, itemFile));
  if (!prs.length) fail(`${key} has no repo`);
  const since = '1970-01-01T00:00:00Z';
  try {
    const me = settingsOf(await boardConfig(site)).github_login || await githubLogin();
    return await Promise.all(prs.map(async ({ repo, number }) => ({ repo, ...reportOf(await fetchPR({ repo, pr: number, since, login: me }), { pr: number, since, me }) })));
  } catch (e) { fail(e.message); }
}

// `pr comment` and `pr reply`: Claude's words on a PR, a number in the board's repo or owner/repo#n in another, posted
// as the board's github-login with the signature and marker added (hub/pr-report.mjs postToPR), so the next `pr` leaves
// them out. A reply clears the inline comment it answers and its thread's replies, a review's own among them; a comment
// clears the comments and reviews of that PR answers names, each of which must be waiting, refused before anything posts
// (docs/adr/2026-11-28-2157-each-pr-comment-waits-until-answered-or-skipped.md). Words go back only to a comment naming
// kickflip, each judged on its own: a reply needs one waiting in its thread, --answers every comment it names, and a
// comment answering none one waiting on that PR
// ([Every message wakes the orchestrator; only a kickflip message gets LLM words back](../docs/adr/2026-12-08-2304-every-message-wakes-the-orchestrator-and-only-a-kickflip-message-gets-llm-words-back.md)).
// The post goes through the one seam for a task's posts, on each task it answers
// ([Every outgoing post of a task goes through one seam](../docs/adr/2026-12-09-0855-every-outgoing-post-of-a-task-goes-through-one-seam.md)):
// one GitHub refuses writes a red line there and fails the command, and one that goes after clears it.
// → {lines}
export async function postPR(site, pr, { replyTo, body, answers }) {
  const command = replyTo === undefined ? 'pr comment' : 'pr reply';
  const ref = parsePRRef(pr) || fail(`${command} takes a PR number or owner/repo#<n>`);
  if (replyTo !== undefined && !/^[1-9]\d*$/.test(replyTo)) fail('pr reply takes the id of the review comment it answers');
  const ids = answers === undefined ? [] : String(answers).split(',').map((id) => id.trim());
  if (ids.some((id) => !/^[1-9]\d*$/.test(id))) fail('--answers takes the ids of the comments or reviews it answers, comma-separated');
  const words = text(body, '--body').trim();
  if (words.split('\n').at(-1) === githubSignOffLine() || words.includes(CLAUDE_MARK)) fail(`${command} adds the signature and the claude-bridge marker itself; pass only your words`);
  const repo = ref.repo || boardRepoOf(needSite(site), {}) || fail(`${command} needs a board on GitHub; this board has no repo there`);
  const name = ref.repo ? pr : `#${pr}`;
  const onPR = (c) => c.repo === repo && c.pr === ref.number;
  // A reply answers, of a review, only its inline comments in that thread.
  const inReply = (c) => (c.findings || []).filter((f) => inThread(f, replyTo));
  const answered = replyTo === undefined
    ? (c) => onPR(c) && c.kind !== 'review_comment' && ids.includes(String(c.id))
    : (c) => onPR(c) && (c.kind === 'review_comment' ? inThread(c, replyTo) : inReply(c).length > 0);
  const queue = await waitingComments(site);
  const waiting = queue.filter(({ comment }) => answered(comment));
  const missing = ids.filter((id) => !waiting.some(({ comment }) => String(comment.id) === id));
  if (missing.length) fail(`no PR comment ${missing.join(', ')} waits on PR ${name}: pr comment --answers takes a waiting comment or review of that PR, and an inline one is answered with pr reply`);
  const rule = `${command} posts words back only to a comment that names kickflip`;
  if (replyTo !== undefined && !waiting.some(({ comment }) => comment.kickflip)) fail(`${rule}; no comment waiting in inline thread ${replyTo} on PR ${name} does: act on it and pr skip it instead`);
  const unnamed = waiting.find(({ comment }) => !comment.kickflip);
  if (ids.length && unnamed) fail(`${rule}; ${unnamed.comment.who}'s ${PR_NOUNS[unnamed.comment.kind]} ${unnamed.comment.id} on PR ${name} names none: act on it and pr skip ${unnamed.key} ${unnamed.comment.id} instead`);
  if (replyTo === undefined && !ids.length && !queue.some(({ comment }) => onPR(comment) && comment.kickflip)) fail(`pr comment without --answers posts only on a PR where a waiting comment names kickflip; none on PR ${name} does`);
  const tasks = new Set((ids.length || replyTo !== undefined ? waiting : queue.filter(({ comment }) => onPR(comment) && comment.kickflip)).map(({ key }) => key));
  const post = { source: 'github', what: replyTo === undefined ? 'a PR comment' : 'a PR reply', pr: { type: 'pr', project: repo, id: ref.number } };
  let url;
  try { url = await postToPR({ repo, pr: ref.number, replyTo, body: signed(words), login: settingsOf(await boardConfig(site)).github_login }); }
  catch (e) {
    for (const key of tasks) await recordPost(site, { ...post, key, error: e.message, whole: e.whole });
    fail(e.message);
  }
  for (const key of tasks) await recordPost(site, { ...post, key, link: url });
  const lines = [`posted on PR ${name}: ${url}`];
  for (const { key, comment } of waiting) {
    const findings = replyTo !== undefined && comment.findings ? inReply(comment) : undefined;
    await clearPRComment(site, key, comment, 'pr-comment-answered', { who: comment.who }, url, findings);
    for (const { id } of findings || [comment]) lines.push(`answered ${comment.who}'s PR comment ${id} on ${key}`);
  }
  return { lines };
}

// docs/adr/2026-11-28-2157-each-pr-comment-waits-until-answered-or-skipped.md
// The hub's poll queues comment, a PR comment that needs a reply ({id, kind, repo, pr, at, who, words, url, in_reply_to?}),
// on card key once: it waits there until answered or skipped.
export async function queuePRComment(site, key, comment) {
  await editItem(site, key, (item) => {
    if (prComments(item).some((c) => c.kind === comment.kind && c.id === comment.id)) return;
    item.pr_comments = [...prComments(item), comment];
  });
}
// Marks pr {repo, number} on card key read to at (hub/github.mjs recordOnCard). repo is the board's.
export const markPRRead = (site, key, pr, repo, at) => editItem(site, key, (item) => { item.prs = markedRead(item, pr, repo, at); });
// Every comment waiting on a card of the board: [{key, comment}].
async function waitingComments(site) {
  const out = [];
  for (const source of await itemSources(site)) {
    const itemFile = await readJSON(source.file, null);
    for (const item of itemFile?.items || []) for (const comment of prComments(item)) out.push({ key: `${source.slug}/${item.id}`, comment });
  }
  return out;
}
// Takes comment off item's queue. With findings, some of a review's inline comments, only those come off, and the
// review with its last one.
export function takeOffQueue(item, comment, findings) {
  const gone = findings && new Set(findings.map((f) => f.id));
  const kept = prComments(item).flatMap((c) => {
    if (c.kind !== comment.kind || c.id !== comment.id) return [c];
    const left = gone ? c.findings.filter((f) => !gone.has(f.id)) : [];
    return left.length ? [{ ...c, findings: left }] : [];
  });
  if (kept.length) item.pr_comments = kept; else delete item.pr_comments;
}
// Takes comment, or some of a review's findings, off card key's queue, with the thread line kind saying how it ended,
// linking link.
async function clearPRComment(site, key, comment, line, inputs, link, findings) {
  await editItem(site, key, (item) => takeOffQueue(item, comment, findings));
  await appendStatus(site, key, line, inputs, { link });
}
// The comment or review with id waiting on item, or the review holding inline comment id, with that one as finding.
export function waitingOn(item, id) {
  const comments = prComments(item);
  const comment = comments.find((c) => String(c.id) === String(id));
  if (comment) return { comment };
  for (const review of comments) {
    const finding = review.findings?.find((f) => String(f.id) === String(id));
    if (finding) return { comment: review, finding };
  }
  return null;
}
// `pr skip <task> <comment id> --why`: a comment waiting on the task that needs no answer, taken off its queue with a
// thread line giving why: one inline comment of a review by its own id, or the review whole by the review's. → {lines}
export async function skipPRComment(site, key, id, why) {
  needSite(site);
  const reason = text(why, '--why').trim();
  const { comment, finding } = waitingOn((await loadToChange(site, key)).item, id)
    || fail(`no PR comment ${id} waits on ${key}: pr skip takes the id of a comment its waits name`);
  await clearPRComment(site, key, comment, 'pr-comment-skipped', { who: comment.who, why: reason }, (finding || comment).url, finding && [finding]);
  return { lines: [`skipped ${comment.who}'s PR comment ${id} on ${key}`] };
}

// [A board post to the outside is a template](../docs/adr/2026-12-08-2345-a-board-post-to-the-outside-is-a-template.md)
export const FIX_VERBS = ['removed', 'fixed', 'added'];
// `pr fixed <task> <comment id> --verb <verb> --commit <sha>`: a comment waiting on the task, anyone's, that a pushed
// commit on its PR's branch fixed. Posts "🛹 <verb> in <commit>" where the comment was written, the commit a link, and
// nothing else, then clears its wait. An inline comment's line goes in its thread, a review's inline comment named by
// its own id or, when it is the only one left, by the review's; in the PR's conversation, which has no threads, the
// verb links the comment the line answers. → {lines}
export async function fixPRComment(site, key, id, { verb, commit }) {
  needSite(site);
  if (!FIX_VERBS.includes(verb)) fail(`--verb is removed, fixed or added, not "${verb}"`);
  if (!/^[0-9a-f]{7,40}$/i.test(commit)) fail(`--commit takes a commit's sha, 7 to 40 hex digits, not "${commit}"`);
  const { itemFile, item } = await loadToChange(site, key);
  const { comment, finding } = waitingOn(item, id)
    || fail(`no PR comment ${id} waits on ${key}: pr fixed takes the id of a comment its waits name`);
  const { findings = [] } = comment;
  if (!finding && findings.length > 1) fail(`review ${id} has ${findings.length} inline comments, each answered in its own thread: pr fixed takes one of ${findings.map((f) => f.id).join(', ')}`);
  const inline = finding || findings[0] || (comment.kind === 'review_comment' ? comment : undefined);
  const { repo, pr } = comment;
  const name = repo === boardRepoOf(site, itemFile) ? `#${pr}` : `${repo}#${pr}`;
  const login = settingsOf(await boardConfig(site)).github_login;
  let sha, url;
  try { sha = await commitOnPR({ repo, pr, sha: commit, login }); } catch (e) { fail(e.message); }
  if (!sha) fail(`commit ${commit} is not on PR ${name}'s branch: pr fixed takes a commit pushed to it`);
  const replyTo = inline && threadOf(inline);
  const said = inline ? verb : `[${verb}](${comment.url})`;
  try { url = await postToPR({ repo, pr, replyTo, body: marked(`🛹 ${said} in ${commitLink({ repo, pr, sha })}`), login }); } catch (e) { fail(e.message); }
  await clearPRComment(site, key, comment, 'pr-comment-fixed', { who: comment.who, verb, sha: sha.slice(0, 7) }, url, finding && [finding]);
  return { lines: [`posted on PR ${name}: ${url}`, `fixed ${comment.who}'s PR comment ${id} on ${key}`] };
}

// `pr rereview <task>`: on each open PR of the task whose head moved past its newest approval (not by the board's own
// doing alone, after-approval.mjs), asks that approver to look again in a fixed line naming the head commit, once per head: the thread's
// rereview-asked line stores the ask, rereview {repo, pr, who, head}, and a PR asked of that approver at its head is
// skipped. Refused when no PR is left to ask. → {lines}
export async function askRereview(site, key) {
  needSite(site);
  const { itemFile, item } = await loadToChange(site, key);
  if (!hasPR(item)) fail(`${key} has no PR`);
  const repo = boardRepoOf(site, itemFile);
  const login = settingsOf(await boardConfig(site)).github_login;
  const asked = (await readThreadLog(threadFile(site, key))).flatMap((m) => (m.rereview ? [m.rereview] : []));
  // An ask from before asks were stored holds only its head's first characters (stored-state-migration.mjs).
  const wasAsked = ({ repo: on, pr, who, head }) => asked.some((a) => a.repo === on && a.pr === pr && a.who === who && head.startsWith(a.head));
  const asks = [];
  const skipped = [];
  for (const p of cardPRs(item, repo)) {
    let fetched;
    try { fetched = await fetchPR({ repo: p.repo, pr: p.number, comments: false }); } catch (e) { fail(e.message); }
    const { view, reviews } = fetched;
    const approval = reviews.filter((r) => r.state === 'APPROVED').sort((a, b) => String(a.submitted_at).localeCompare(String(b.submitted_at))).at(-1);
    if (view.state !== 'OPEN' || !approval?.user?.login || approval.commit_id === view.headRefOid
      || await boardsOwnSince(item, p, approval.commit_id, view.headRefOid).catch((e) => fail(e.message))) continue;
    const inputs = { who: approval.user.login, pr: prRefOf({ repo: p.repo, number: p.number }), sha: view.headRefOid.slice(0, 7) };
    const rereview = { repo: p.repo, pr: p.number, who: approval.user.login, head: view.headRefOid };
    (wasAsked(rereview) ? skipped : asks).push({ ...p, inputs, rereview });
  }
  const skips = skipped.map((s) => `PR ${prNames([s], repo)} at ${s.inputs.sha}`);
  if (!asks.length && skipped.length) fail(`every PR on ${key} that changed after its approval was already asked to be looked at again at its head (${skips.join(', ')}): pr rereview asks once per head`);
  if (!asks.length) fail(`no PR on ${key} changed after its approval, so no approver has anything to look again at`);
  const lines = [];
  for (const a of asks) {
    const name = prNames([a], repo);
    let url;
    try { url = await postToPR({ repo: a.repo, pr: a.number, body: marked(`🛹 @${a.inputs.who}, changed after your approval in ${commitLink({ repo: a.repo, pr: a.number, sha: a.rereview.head })}: please look again`), login }); }
    catch (e) { fail(e.message); }
    await appendStatus(site, key, 'rereview-asked', a.inputs, { link: url, rereview: a.rereview });
    lines.push(`asked ${a.inputs.who} to look again at PR ${name}: ${url}`);
  }
  return { lines: [...lines, ...skipped.map((s) => `skipped PR ${prNames([s], repo)}: already asked at ${s.inputs.sha}`)] };
}
