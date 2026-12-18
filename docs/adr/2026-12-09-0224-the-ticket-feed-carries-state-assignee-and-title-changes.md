---
status: accepted
---

# The ticket feed carries state, assignee and title changes

The ticket intake work agreed with the owner that the feed carries new tickets, comments, and state and relation
changes, with `kickflip tickets show <id>` for a ticket's history.
[Any session subscribes to a Linear project or ticket](2026-12-09-0130-any-session-subscribes-to-a-linear-project-or-ticket.md)
and [GitHub issues join the ticket feed](2026-12-09-0152-github-issues-join-the-ticket-feed.md) built the comments and
new tickets. This adds a followed ticket's changes and the history.

Decided:

- **One more entry kind.** A change is `{kind: 'change', ticket, field: state | assignee | title, from, to, by?, at,
  url}`, `from` or `to` null for none (unassigned). `by` is whoever made it, a Linear user's name or a GitHub login,
  and is left out when the source names nobody, such as an integration's change. A ticket's follower hears its
  changes; a project's or repo's follower hears the changes to every ticket in it. A change or new ticket kickflip made
  carries `ours: true` and prints "by kickflip"
  ([One hub-wide record of our own posts](2026-12-14-1406-one-hub-wide-record-of-our-own-posts.md)).
- **Read from the source's own record, not a diff.** Linear's issue history and GitHub's timeline events each name
  the change, its before and after, and who made it. Diffing the last-seen title, state and assignee could name no
  `by`, and would miss a project ticket's first change, since nothing would have been seen of it before.
- **Linear: the subscribers' second query widens.** The query that read the subscribed projects' new issues
  (`linear.mjs ticketNews`) now reads the issues updated since the oldest session's mark, in the subscribed projects
  or among the subscribed tickets, and the state, assignee and title changes in each one's history made since then.
  Nothing updated or changed since the mark is dropped. The issues come 50 a page, read on by the page's cursor, each
  with its first 10 history entries. An issue with more history has it read on by cursor, 20 issues an aliased query
  a round, until none is left. The read leans on no order of Linear's: it stops early only when an issue's pages run
  newest first and have reached the mark, and orders the changes by `createdAt` itself. Linear multiplies nested page
  sizes into a query's complexity, and each page stays well under its limit (one 100-issue page with 20 entries each
  would not). Any page Linear fails fails the read, so every session's mark stays put until a beat reads every page,
  as a GitHub repo's feed does. New tickets still come from `createdAt`. A state set as the issue was made (from none) is not a change.
  `heard.issues` marks the newest new ticket or change heard. A usual beat stays at two queries. Further pages come when more than 50 issues were updated, or when an
  updated issue has more than 10 history entries and Linear lists them oldest first, or more than 10 are new.
- **GitHub: the check's feed alias reads the events too.** Each issue in a listened repo's feed also brings its last
  20 `RenamedTitleEvent`, `AssignedEvent`, `UnassignedEvent`, `ClosedEvent` and `ReopenedEvent` timeline items. An
  event updates its issue, so it is on the feed's pages. A state reads open or closed, or closed as GitHub's reason when
  it isn't completed (closed as not planned). A board's listener passes changes over: a task's issue closing reaches it
  through the issue pull, as before.
- **History is the feed, shown.** `kickflip tickets show <TEAM-n | owner/repo#n>` and the hub's `tickets_show` tool
  print the ticket as Linear or GitHub has it now (title, state, assignee, link) and then each entry on it in the
  session's feed, oldest first, with the comments' words. It marks nothing read. The history is what the session heard,
  from its subscribe on, not the source's whole record.

Left out: relation changes. Their mirror is still being decided; once Linear relations are read
onto tasks, a relation change is the next entry kind here, from the same read.

Considered:

- a snapshot of each followed ticket's fields, diffed each beat: no `by`, and no change heard on a ticket not yet seen.
- the board's issue pull query (`openIssues`) for Linear: it reads each board's own project, not a session's tickets or
  other projects, and only open issues, so a ticket closing would be missed.
- a history read of the source's whole record for `show`: one more query per call for what the feed already holds
  since the session subscribed.
