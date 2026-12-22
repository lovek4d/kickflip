// A card's waits on the orchestrator that a PR opens (domain.mjs orchestratorWaitsOf): each PR comment or review queued
// on it.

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
// then owed from that done. A person's comment the orchestrator owes is from outside the board (wait-order.mjs); a bot's
// (hub/github.mjs queued), or one in its builder's hands, keeps its lane's place.
export function prCommentWaits(it, facts) {
  return facts.prComments.map((c) => {
    const told = facts.told.find((t) => t > String(c.at));
    const done = told && facts.dones.find((t) => t > told);
    const held = told && !done;
    return { kind: PR_COMMENT, since: c.at, id: c.id, who: c.who, words: c.words, url: c.url, next: held ? BUILDER_ANSWERS : PR_COMMENT_NEXT(c, it), ...(told ? { owed: held ? null : done } : {}), ...(c.bot || held ? {} : { from: 'outside' }) };
  });
}
