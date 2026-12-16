# One hub-wide record of our own posts

kickflip posts as the owner on Linear, Slack and GitHub, then reads each place back, so each reader must tell our posts
from the owner's. Each place did this its own way, and each record was kept per listener: a board's
`data/linear-comments.json` `posted`, a session's `posted` in `subscriptions.json`, a board's Slack timestamps read
through `boardPosts`. A comment one listener posted was heard by every other as the owner's: a session's Linear comment
on a board's issue woke that board, and a board's comments reached a following session.

- **One module.** `hub/our-posts.mjs` owns it: `noteOurs(place, id)` where a post goes out, and
  `isOurs({place, id, text, mine})` at every reader.
- **Noted at one spot per place.** Linear: the client's `postComment` (`tickets/linear.mjs`), which every Linear comment
  goes through, a board's, the hub's or a session's. It makes the comment's id (a UUID v4, which Linear's
  `CommentCreateInput` takes), notes it, then posts, so a poll that reads the comment before the post returns already
  knows it. A post that fails keeps its id noted: Linear may have made the comment all the same (a timed-out request),
  an id never used again harms nothing, and it ages out as any entry does. Slack: the poll's `recordSends`, which records every message the
  connector posted, queued ones included, noting its ts before its record; a reaction's ts is the message it went on,
  so it is not noted.
- **GitHub notes nothing.** Every post Claude writes there carries `CLAUDE_MARK`, so the owner's post carrying it is ours.
  The marker moved into the module; `hub/pr-report.mjs` re-exports it.
- **The sign-off decides nothing.** A Slack message goes by its noted ts alone; the sign-off stays on LLM-written posts
  as words for people ([our posts are told by their recorded ids, never by the signature](2026-12-16-1519-our-posts-are-told-by-their-recorded-ids-never-by-the-signature.md),
  which dropped the fallback this first kept).
- **One file, hub-wide.** `~/.claude/kickflip/our-posts.json` `{linear: {id: at}, slack: {ts: at}}`, written under its
  lock by any process. An entry is dropped after 30 days, not once read, since several listeners read one post.

This replaces the per-board list of
[The poll passes over a ticket comment by the id the board records](2026-12-14-1040-the-poll-passes-over-a-ticket-comment-by-the-id-the-board-records.md),
and the sessions' `posted` lists.

Gaps that stay:

- A Slack thread one of our posts opened before the record began is not known as ours to DM intake, which knew it from
  the boards' stored timestamps; an @kickflip reply in such a thread files as an ask.
