---
status: accepted
---

# GitHub issues join the ticket feed

The ticket intake work agreed with the owner that a session follows tickets by project, repo or ticket, and that the
feed carries GitHub issues beside Linear's. Until now nothing heard a GitHub issue's comments: the hub's GitHub check
read only PR comments, and a board on GitHub issues learned of an issue only when the pull filed it or the close
reached its task. This extends
[any session subscribes to a Linear project or ticket](2026-12-09-0130-any-session-subscribes-to-a-linear-project-or-ticket.md)
to GitHub.

Decided:

- **The GitHub check's one query reads the issues.** `hub/pr-report.mjs fetchPRs` gains a `feed<i>` alias per listened
  repo: its issues updated since the oldest listener's mark, newest first, 50 a page, each with its last 50
  comments. A comment updates its issue, so a new one's issue is among them. A page with more after it is read on by
  its cursor, one more query a page in the same check, until GitHub has no more: every issue on them was updated since
  the mark, so stopping early would drop news. Likewise an issue whose oldest comment brought is still after the mark
  and has comments before it has those read, 50 a page, back past the mark. A repo one of whose pages GitHub doesn't
  answer counts as unread, so its listeners' marks stay until a check reads it whole. The `issues` connection holds no pull
  request, so PR comments stay with the PR flow. No query of its own and no REST call: it rides the check, every minute
  while the owner is here and every 5 while away
  ([the hub checks every minute while you're here](2026-11-04-0226-the-hub-checks-every-minute-while-youre-here-and-every-5-when-away.md)).
- **Listeners, as the Linear poll has.** `tickets/github-comments.mjs` gathers one listener per board with an open task
  on one of its repo's issues and one per session following a GitHub repo or issue, each `{repos, since, heard, mark}`.
  Each hears what came in after its mark, oldest first, and marks each, including what it passes over, so a busy repo
  moves every mark on. A listener one of whose repos the query didn't answer hears nothing that check.
- **A board hears its tasks' issues.** A comment on an open task's issue is an `item-message` carrying `github {by?,
  link, issue}`, which wakes the orchestrator, as a Linear comment is
  ([comments on a board's Linear issues reach its tasks](2026-12-05-1458-comments-on-a-boards-linear-issues-reach-its-tasks.md)).
  A bot's is a thread line via GitHub, which wakes no one; the hub's own posts carry the marker
  (`hub/pr-report.mjs CLAUDE_MARK`) and are passed over. The owner's comment naming kickflip is their word; their other
  comments carry their login, and clear each recommended reply waiting on that issue
  ([a message that wants the owner's answer gets a private recommended reply](2026-12-08-2330-a-message-that-wants-the-owners-answer-gets-a-private-recommended-reply.md)).
  The orchestrator's reply to one naming kickflip queues in `data/github-issues.json` and the next check posts it on
  the issue, signed; to any other, `reply` refuses
  ([every message wakes the orchestrator; only a kickflip message gets LLM words back](2026-12-08-2304-every-message-wakes-the-orchestrator-and-only-a-kickflip-message-gets-llm-words-back.md)).
  The board's first read starts from then.
- **A session subscribes to a repo or an issue.** `tickets_subscribe` takes `repo` (owner/repo) or `ticket` naming an
  issue (owner/repo#n), checked with gh: a PR's number is refused. The record keeps them in lower case beside the
  Linear ones, with a `heard.github` mark. A repo's follower hears its new issues and every comment on its issues; an
  issue's, its comments. Entries take the feed's one shape, the ticket owner/repo#n. `ticket_comment` posts on an issue
  the session follows, directly or through its repo, signed with the marker, and the session's own comments are passed
  over by the ids it posted. A GitHub target needs no Linear key. On the command line a word with a slash is a Linear
  project when the part before it is a team key in capitals, else a GitHub repo.

Left out: the page drawing an issue comment as a copied message, as it draws Slack's and Linear's (it shows the author
with a GitHub footer); state and relation changes in the feed.

Considered:

- a GraphQL query of its own per beat: the check's query already reads the board repos, and one more alias costs about
  a point.
- the REST `issues/comments?since=` per repo: a call per repo per check, where the alias costs none.
- one alias per followed issue: a repo's feed already holds every issue updated since the mark, so a followed issue
  reads its repo's feed.
