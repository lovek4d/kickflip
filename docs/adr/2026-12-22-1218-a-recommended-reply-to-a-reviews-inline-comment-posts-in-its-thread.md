# A recommended reply to a review's inline comment posts in its thread

Since [Each inline comment of a review is answered in its own thread](2026-12-22-1201-each-inline-comment-of-a-review-is-answered-in-its-own-thread.md),
a fixed line and a direct reply go under the comment they answer. A recommended reply
([A message that wants the owner's answer gets a private recommended reply](2026-12-08-2330-a-message-that-wants-the-owners-answer-gets-a-private-recommended-reply.md))
could name only the review's wait, so the owner's approved answer to one comment posted in the PR's conversation and
took every other comment of the review off the queue unanswered.

- **`item recommend` takes an inline comment's id**, as `pr fixed` and `pr skip` do. The reply posts in that comment's
  thread and takes only that comment off the queue; the review ends with its last one.
- **The review's own id still answers it whole**, in the conversation, for words that answer the review's body.
- **The review's wait offers the recommendation per inline comment**, and names the review's id for its body.
