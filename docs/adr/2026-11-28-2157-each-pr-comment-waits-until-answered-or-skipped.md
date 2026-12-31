# Each PR comment waits until answered or skipped

Superseded in part by [a change on a pull request wakes the orchestrator only through its own wait](2026-12-30-1645-a-change-on-a-pull-request-wakes-the-orchestrator-only-through-its-own-wait.md): the hub moves the mark, one per PR, and `--gh-since` is gone with its guard. The queue stands.

`pr <task>` lists every comment, inline comment and review since the task's one `gh_since`, and the session moved that
cursor by hand. Moving it past the newest comment after answering only some dropped the rest silently. The owner
(#1254, after #1224's keyword rule): every PR comment that needs a reply is queued on its task until it is answered.

- **The queue.** The hub's poll (`hub/github.mjs` `recordOnCard`) queues each new comment that needs a reply on its
  card, once, as `pr_comments` [{id, kind, repo, pr, at, who, words, url, in_reply_to?}] (`board/cards.mjs`
  `queuePRComment`). Needing a reply: a reviewer's or Codex's comment, inline comment or review, and the owner's own
  when it names claude or kickflip (#1224, `reportOf`'s `events`). An approval, or a review with no body, never queues:
  it asks nothing. Codex's comments queue with no thread line, as before; the others keep theirs. A comment is queued
  before its thread line, so a failed write retries both on the next check, and the queue holds each id once.
- **One wait each.** Each queued comment is a `pr-comment` orchestrator wait from when it was written
  (`domain.mjs` `orchestratorWaitsOf`), naming who wrote it, its first words, its link and how to answer it, in every
  lane a card can be in, Done included, so none drops at a merge. It is never the card's own wait (`it.orchestrator`): the
  card's status line keeps saying what the PR is doing, since live status is for when the orchestrator works a wait
  (the owner, 11/28).
- **Answered where it was written.** `pr reply <pr> <id>` posts in an inline comment's thread and clears the waiting
  inline comments of that thread, the first one and its replies (GitHub replies only to a thread's first comment).
  `pr comment <pr> --answers <id,…>` posts on the PR conversation and clears the comments and reviews it names, refusing
  one not waiting on that PR before anything posts. Each clear writes a green "Answered the PR comment from <who>" line
  linking the reply.
- **Skipped with a reason.** `pr skip <task> <id> --why "<reason>"` clears a comment that needs no answer, with a grey
  "Skipped the PR comment from <who>: <reason>" line linking the comment.
- **The cursor.** `item set --gh-since` refuses a time at or past a comment still waiting. A comment queues only once it
  is after `gh_since`, so the cursor never passes a waiting one and `pr <task>` keeps listing it.
- **The card shows it.** An orange "N comments" badge sits beside the PR badges while any wait (`queuedComments`), and the
  waits sheet lists each comment as its own row: who wrote it, its first words and an Open comment link (take A of the
  prototype round).

Superseded in part by [Every message wakes the orchestrator; only a kickflip message gets LLM words back](2026-12-08-2304-every-message-wakes-the-orchestrator-and-only-a-kickflip-message-gets-llm-words-back.md): every comment with words queues, the owner's without a codeword and Codex's included, Codex's with a thread line; "claude" is no codeword. `pr reply` and `pr comment` post only to a comment naming kickflip, and `pr skip` ends any other once handled.

Amended by [A review and its inline comments are one wait](2026-12-10-0254-a-review-and-its-inline-comments-are-one-wait.md): a review's inline comments queue in its one wait, and a comment queued before `builder resume` to a running builder is that builder's to answer.
