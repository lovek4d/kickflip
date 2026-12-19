# One hub-wide record of our own posts

kickflip posts as the owner on Linear, Slack and GitHub, then reads each place back, so each reader must tell our posts
from the owner's. Each place did this its own way, and each record was kept per listener: a board's
`data/linear-comments.json` `posted`, a session's `posted` in `subscriptions.json`, a board's Slack timestamps read
through `boardPosts`. A comment one listener posted was heard by every other as the owner's: a session's Linear comment
on a board's issue woke that board, and a board's comments reached a following session.

- **One module.** `hub/our-posts.mjs` owns it: `noteOurs(place, id)` where a post goes out, and
  `isOurs({place, id, text, mine})` where a place is read.
- **The read functions tag entries.** Each function that turns what a place answers into entries sets `ours: true` or
  `false` on every one: Linear's `issueComments` and `ticketNews`, GitHub's `fetchPR`, `fetchPRs` (its issue feed
  included), `reviewsSince` and `prForReview`, and the Slack poll's `taggedReads`. Every other reader takes the field and
  none calls `isOurs`, which a test in `hub/our-posts.test.mjs` holds, so a new reader can't forget to ask. Slack is
  tagged in the poll rather than the connector because one call both posts and reads: the sends are noted first.
- **What a reader does with ours is its own.** A comment of ours is passed over by every listener. A ticket or change of
  ours reaches a session's feed marked `ours`, printed "by kickflip", since a session wants to know the ticket moved.
  `review post` refuses only for a newer review or comment not ours, and `review overlap` marks ours "(kickflip)".
- **Comments are noted at one spot per place.** Linear: the client's `postComment` (`tickets/linear.mjs`), which every Linear comment
  goes through, a board's, the hub's or a session's. It makes the comment's id (a UUID v4, which Linear's
  `CommentCreateInput` takes), notes it, then posts, so a poll that reads the comment before the post returns already
  knows it. A post that fails keeps its id noted: Linear may have made the comment all the same (a timed-out request),
  an id never used again harms nothing, and it ages out as any entry does. Slack: the poll's `recordSends`, which records every message the
  connector posted, queued ones included, noting its ts before its record; a reaction's ts is the message it went on,
  so it is not noted.
- **Linear's created issues and edits are noted too.** `createIssue` makes the issue's id and notes it first, as a comment
  does. An edit takes no id of ours, so `assignIssue` and the state moves note it afterwards, as
  `<history entry's id>:<state | assignee>:<id of the value set>`. The entry comes from the edit's own answer, or from one
  more read when it isn't there yet. The entry's id alone is not enough: Linear groups nearby changes into one entry, so
  the owner's own change just after ours can share it. With the field and value in the key, what they change reads as
  theirs.
- **GitHub's posts are not noted.** Every post Claude writes there carries `CLAUDE_MARK`, so the owner's post carrying it
  is ours. The marker moved into the module; `hub/pr-report.mjs` re-exports it. The owner's logins are the account the
  read runs as and, in the hub's one check for every board, each board's own.
- **GitHub's issue edits are noted** (added 2026-12-18). An assign, close or reopen holds no text to carry the marker, so
  the GitHub ticket source (`tickets/tickets.mjs`) notes its timeline event's id, which the issue feed reads back. `gh
  issue` names no event, so the edit goes through GitHub's GraphQL mutations: one read of the issue's newest event of that
  type, then the mutation, whose reply brings the newest again, or one more read when that doesn't show a new one. An
  edit that changed nothing makes no event, so it notes none, rather than the older event, which may be the owner's.
- **The sign-off decides nothing.** A Slack message goes by its noted ts alone; the sign-off stays on LLM-written posts
  as words for people ([our posts are told by their recorded ids, never by the signature](2026-12-16-1519-our-posts-are-told-by-their-recorded-ids-never-by-the-signature.md),
  which dropped the fallback this first kept).
- **One file, hub-wide.** `~/.claude/kickflip/our-posts.json` `{linear: {id: at}, slack: {ts: at}, github: {event id: at}}`,
  written under its lock by any process. An entry is dropped after 30 days, not once read, since several listeners read one post.

This replaces the per-board list of
[The poll passes over a ticket comment by the id the board records](2026-12-14-1040-the-poll-passes-over-a-ticket-comment-by-the-id-the-board-records.md),
and the sessions' `posted` lists.

Gaps that stay:

- A Slack thread one of our posts opened before the record began is not known as ours to DM intake, which knew it from
  the boards' stored timestamps; an @kickflip reply in such a thread files as an ask.
- An edit to a Linear issue reads as the owner's when a poll reads it before it is noted, or when neither the edit's
  answer nor the second read shows its history entry.
- An edit to a GitHub issue reads as the owner's in the same two cases, and the owner's own edit of the same kind, made
  between the first read and the mutation, reads as ours when ours then changes nothing.
- A close GitHub makes from a landed commit's or a merged PR's "closes" words reads as the owner's: no call of ours makes
  that event.
