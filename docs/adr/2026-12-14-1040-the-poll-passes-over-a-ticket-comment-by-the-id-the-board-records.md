# The poll passes over a ticket comment by the id the board records

The board's "PR opened" and "Landed on" comments
([A task's PR or landed commit is commented on its ticket](2026-11-19-1600-a-tasks-pr-is-commented-on-its-ticket.md))
are posted with Hub's Linear key, so Linear names the owner as their author. The comment poll passed over only the
comments the hub itself posted, so it read these back as the owner's messages, and each opened a wait for a reply.

- **The same record.** `commentTicket`'s Linear path adds the posted comment's id to `data/linear-comments.json`
  `posted`, the list the hub's own replies and mirror copies go in. The poll drops an id once it has read it back.
  GitHub's comments need none: their signature marks them.
- **Read after the fetch.** The board posts from its own process, at any time, so the poll reads `posted` for each
  comment it has fetched, not once before the query.
- **Not by the signature line.** A Linear comment carries none unless the hub's posts add it, and the words of a
  comment should not decide whether it is the owner's.

One gap stays: a poll whose query returns a comment before the poster has written its id hears it.
It is closed since: the client makes each comment's id and records it before posting
([One hub-wide record of our own posts](2026-12-14-1406-one-hub-wide-record-of-our-own-posts.md)).
