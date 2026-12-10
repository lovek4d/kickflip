// A card's waits on the orchestrator that a PR opens (domain.mjs orchestratorWaitsOf): each PR comment or review queued
// on it, and its review gone stale.

// [Every message wakes the orchestrator; only a kickflip message gets LLM words back](../docs/adr/2026-12-08-2304-every-message-wakes-the-orchestrator-and-only-a-kickflip-message-gets-llm-words-back.md):
// the orchestrator handles every message; only one naming kickflip takes words back, and anything else it does ends
// with the message marked, posting nothing.
export const HANDLE = 'act on it (a fix, a question for the owner, or nothing)';
export const UNNAMED = 'it names no kickflip, so nothing posts back to it';
// [A message that wants the owner's answer gets a private recommended reply](../docs/adr/2026-12-08-2330-a-message-that-wants-the-owners-answer-gets-a-private-recommended-reply.md):
// one that wants the owner's answer ends with the reply recommended to them instead.
export const RECOMMEND = (key, id) => `, or, when it wants the owner's answer, item recommend ${key} ${id} --text "<the reply you recommend>"`;
// docs/adr/2026-11-28-2157-each-pr-comment-waits-until-answered-or-skipped.md: a reply goes where its comment was
// written, an inline one in its thread, which GitHub names by its first comment.
export const PR_COMMENT = 'pr-comment';
export const PR_NOUNS = { issue_comment: 'comment', review: 'review', review_comment: 'inline comment' };
// A PR review past this in review reads stale, still In Review (docs/adr/2026-10-29-1639-a-pr-in-review-shows-its-age-and-goes-stale-after-seven-days.md).
export const STALE_AFTER = 7 * 24 * 60 * 60000;

// Whether queued comment c is answered by a reply in inline thread replyTo: an inline comment of that thread, or a
// review one of whose inline comments (findings) is in it
// ([A review and its inline comments are one wait](../docs/adr/2026-12-10-0254-a-review-and-its-inline-comments-are-one-wait.md)).
export const inThread = (c, replyTo) => (c.kind === 'review_comment' ? [c] : c.findings || []).some((f) => [f.id, f.in_reply_to].map(String).includes(String(replyTo)));

function PR_COMMENT_NEXT(c, it) {
  const ref = c.repo === it.repo ? `${c.pr}` : `${c.repo}#${c.pr}`;
  const answer = c.kind === 'review_comment' ? `pr reply ${ref} ${c.in_reply_to ?? c.id}` : `pr comment ${ref} --answers ${c.id}`;
  const findings = c.findings?.length ? ` and its ${c.findings.length} inline finding${c.findings.length === 1 ? '' : 's'}` : '';
  const comment = `${c.who}'s ${PR_NOUNS[c.kind]}${findings} on PR ${c.repo === it.repo ? '#' : ''}${ref}`;
  const skip = `pr skip ${it.key} ${c.id} --why "<what you did>"`;
  // [A board post to the outside is a template](../docs/adr/2026-12-08-2345-a-board-post-to-the-outside-is-a-template.md)
  const fixed = `a pushed fix ends it with pr fixed ${it.key} ${c.id} --verb removed|fixed|added --commit <sha>`;
  return c.kickflip ? `Handle ${comment}, which names kickflip: answer it where it was written with ${answer} --body "<answer>", or act on it and ${skip}; ${fixed}`
    : `Handle ${comment}: ${HANDLE}, then ${skip}${RECOMMEND(it.key, c.id)}; ${fixed}; ${UNNAMED}`;
}

// [A review and its inline comments are one wait](../docs/adr/2026-12-10-0254-a-review-and-its-inline-comments-are-one-wait.md)
export const BUILDER_ANSWERS = 'The builder answers after its push';
// Each queued PR comment's wait, from when it was written, until it is answered or skipped. One queued before the
// orchestrator passed the card's running builder words (builder resume: a builder-told line, facts.told) is that
// builder's to answer: in its hands (owed null) until a build on the card is done after those words (facts.dones),
// then owed from that done.
export function prCommentWaits(it, facts) {
  return facts.prComments.map((c) => {
    const told = facts.told.find((t) => t > String(c.at));
    const done = told && facts.dones.find((t) => t > told);
    const held = told && !done;
    return { kind: PR_COMMENT, since: c.at, id: c.id, who: c.who, words: c.words, url: c.url, next: held ? BUILDER_ANSWERS : PR_COMMENT_NEXT(c, it), ...(told ? { owed: held ? null : done } : {}) };
  });
}

// docs/adr/2026-11-06-1653-the-orchestrator-reviews-every-lane-on-a-schedule.md
const STALE_NEXT = (stall) => `Find out why the review went stale (CI red, a conflict, changes requested, reviewers silent) and fix what you can: rebase, CI, comments; re-ping silent reviewers once in Slack; write one thread line, naming who when only a reviewer owes it, which leaves it with them for another week; ask the owner only for a decision (close it, change reviewers); or ${stall}`;
// Who an answered stale review waits on: who GitHub still requests a review from on the card's open PRs, else the
// card's reviewers who haven't approved, else its reviewers.
function waitingOn(it) {
  const requested = [...new Set(it.prs.filter((p) => p.state === 'OPEN').flatMap((p) => p.requested || []))];
  const names = requested.length ? requested : Object.entries(it.review || {}).filter(([, r]) => r.state !== 'approved').map(([name]) => name);
  return names.length ? names.join(', ') : 'its reviewers';
}
// [A review and its inline comments are one wait](../docs/adr/2026-12-10-0254-a-review-and-its-inline-comments-are-one-wait.md):
// the stale review's wait, from when the review crossed STALE_AFTER. The orchestrator's first thread line after that
// (facts.spoke) answers it: the wait is the reviewers' (owed null) for another STALE_AFTER from that line, then the
// orchestrator's again, from then, until its next line. → the wait at facts.now
export function staleReviewWait(it, facts, stall) {
  let since = Date.parse(it.inReviewSince) + STALE_AFTER;
  for (;;) {
    const at = new Date(since).toISOString();
    const answer = facts.spoke.find((t) => t > at);
    if (!answer) return { kind: 'stale', since: at, daily: true, next: STALE_NEXT(stall) };
    since = Date.parse(answer) + STALE_AFTER;
    if (since > facts.now) return { kind: 'stale', since: answer, owed: null, next: `Waiting on ${waitingOn(it)}; back to you ${new Date(since).toISOString().slice(0, 10)} if it is still in review` };
  }
}
