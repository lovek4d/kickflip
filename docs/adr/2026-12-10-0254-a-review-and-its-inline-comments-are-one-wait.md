# A review and its inline comments are one wait

Amended by [Each inline comment of a review is answered in its own thread](2026-12-22-1201-each-inline-comment-of-a-review-is-answered-in-its-own-thread.md):
a review's inline comments are answered one at a time, and it clears with the last.

The orchestrator's waits panel showed a Codex review three times: the review, whose body is only boilerplate, as an
empty quote, and each of its two inline comments as its own `pr-comment` wait. A task's builder told to answer the
review after its push left the wait ageing red on the orchestrator, and a stale review the orchestrator had already
answered (posted why, pinged the code owners) stayed red with nothing left for it to do (#1357).

- **One wait per review.** GitHub names the review each inline comment belongs to (`pullRequestReview` in the hub's
  GraphQL check, `pull_request_review_id` in REST). The hub's poll (`hub/github.mjs` `recordOnCard`) folds a review's
  inline comments into the review's one queued entry as `findings` [{id, url, in_reply_to?, words?, path?, line?}]; they
  no longer queue on their own. A review with findings queues whatever its body; one with no body and no finding still never does.
- **Boilerplate reads as nothing.** A review body stripped of a bot's wrapping (a Codex Review heading, its "automated
  review suggestions" and "Reviewed commit" lines, a `<details>` block, an HTML comment) that leaves nothing is empty:
  no thread line, and the wait's words are its first finding's title (its first line with words, badges and emphasis
  gone), else "Codex review: N findings" ("Review: N findings" for anyone else).
- **Answering it.** The review clears whole by `pr comment --answers <review>` or `pr skip` on the review's id; `pr
  reply`, `pr fixed` and `pr skip` take its inline comments off one at a time.
- **Handed to the builder.** `builder resume` to a running builder writes its `builder-told` line; each PR comment
  queued before that line is the builder's to answer: its wait reads "The builder answers after its push" and is in
  another's hands (owed null, grey, waking nobody) until a build on the card is done after the line, then owed from that
  done. No mark is stored: the line and the build records say it.
- **An answered stale review waits on its reviewers.** The orchestrator's first thread line of its own (not a board or
  command line) after the review went stale answers it: the stale wait reads "Waiting on <who>; back to you <date> if it
  is still in review" and is in the reviewers' hands for another seven days from that line, then the orchestrator's
  again until its next line. Who is whom GitHub still requests a review from on the card's open PRs (`reviewRequests`,
  carried in the hub's PR summary to the board as `requested`), else the card's reviewers who haven't approved. The
  card still reads stale. It is listed, grey, rather than dropped, as every wait is
  ([every wait is listed and working is display-only](2026-11-13-1800-every-wait-is-listed-and-working-is-display-only.md)).
  The hub's own pings for #1351 will feed the same state.

[A review never goes stale; the digest shows its age](2026-12-18-2330-a-review-never-goes-stale-the-digest-shows-its-age.md)
removed the stale review and its answered wait. The PR waits live in `board/pr-waits.mjs`, out of `board/domain.mjs`.

Not done: a review arriving during the reviewers' week doesn't restart it early; the week runs from the orchestrator's
line.

Amends [Each PR comment waits until answered or skipped](2026-11-28-2157-each-pr-comment-waits-until-answered-or-skipped.md)
(one wait each, but a review's inline comments are its own) and
[A stale review and a silent builder join the orchestrator list](2026-11-05-0200-a-stale-review-and-a-silent-builder-join-the-orchestrator-list.md)
(a thread line no longer only picks a stale review up: it answers it for a week).
