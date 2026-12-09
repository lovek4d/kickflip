---
status: accepted
---

# Any session subscribes to a Linear project or ticket

The ticket intake work (12/06–12/08) agreed with the owner that any Claude session, not only a board's orchestrator,
can follow Linear tickets: subscribe by project or ticket, be told of new tickets and comments, and comment back as its
only write. Boards keep following their own project from their settings, as
[comments on a board's Linear issues reach its tasks](2026-12-05-1458-comments-on-a-boards-linear-issues-reach-its-tasks.md).

Decided:

- **The hub keeps the record.** `tickets/subscriptions.mjs` holds `~/.claude/kickflip/tickets/subscriptions.json`: each
  session, by its Claude session id, with what it follows (a ticket `TEAM-n`, or a team's project stored by its Linear
  id and name), the newest comment and new ticket it heard, and the ids of the comments it posted. Subscribing checks the
  ticket or project with Linear, and hearing starts then: nothing from before comes in. A session's last unsubscribe
  forgets it and its feed. So does the session's death: on each comment poll beat, before the poll, the hub forgets
  every subscribed session `hub/live.mjs liveSessions` no longer lists, record, feed and marks, with a hub.log line
  each, so a dead session costs no Linear query and grows no feed. While liveness can't be read, none is forgotten.
- **One poll for boards and sessions.** The Linear comment poll (`tickets/linear-comments.mjs`) gathers listeners, one
  per board with an open task on its project and one per subscribed session, each with its own writes, and reads the
  comments on all their projects and tickets in one query (`linear.mjs issueComments`, an `or` of project and ticket
  filters). A board's writes are unchanged: its tasks' threads and events. A session's go to its feed. The same beat
  then reads the new issues of every subscribed project in one more query (`newIssues`). Two queries a beat at most, on
  the poll's 15 s clock (30 s while the owner is away), stay well inside Linear's 2,500 requests an hour.
- **Delivery is the board's pair, not MCP.** Channels can't wake a background session
  ([orchestrators keep the watcher](2026-12-08-2245-orchestrators-keep-the-watcher-channels-cant-wake-a-background-session.md)),
  so a session hears its feed through `kickflip tickets wait`, run in the background, which exits with what came in,
  and through the PostToolUse hook (`hooks-plugin/hooks/board-messages.mjs`), which after each tool call names each
  entry it hasn't read or been told of, never the words. `kickflip tickets read` prints the words and marks them read.
  The words are printed as Linear's, not the owner's: they approve nothing.
- **Its tools join the one outside endpoint.** `tickets_subscribe`, `tickets_unsubscribe`, `tickets_list` and
  `ticket_comment` are tools of the hub's MCP endpoint beside `boards` and `file`
  ([any session reads the boards and files through the hub's MCP endpoint](2026-12-08-1638-any-session-reads-the-boards-and-files-through-the-hubs-mcp-endpoint.md)).
  A call there carries no Claude session id, so each tool takes `session`, the caller's `$CLAUDE_CODE_SESSION_ID`. The
  `kickflip tickets` commands read that variable and call the same tools, so the hub alone writes the record.
  `kickflip attach` also links the `kickflip-tickets` skill (`tickets/kickflip-tickets/SKILL.md`), which tells a
  session how to follow, hear and comment.
- **A session's only write is a comment, and it follows the codeword rule.** `ticket_comment` posts on a ticket the
  session follows, directly or through its project, signed as the board's posts are. A comment answering one in its
  feed names it (`answers`) and is refused unless that comment names kickflip
  ([every message wakes the orchestrator; only a kickflip message gets LLM words back](2026-12-08-2304-every-message-wakes-the-orchestrator-and-only-a-kickflip-message-gets-llm-words-back.md)).
  The hub passes over the comments a session posted when it hears that session's tickets.

Left out: GitHub repo subscriptions, and state and relation changes in the feed. The board's issue pull still reads its
project's open issues in the GitHub poll: a session's new tickets come from the creation-time query, which reads every
subscribed project at once.

Considered:

- MCP notifications streamed to the subscriber, the owner's first pick, ruled out by the spike above.
- an endpoint of its own for tickets, a second attach step the owner declined.
- naming the subscriber by an MCP session the hub issues: the hook and `kickflip tickets wait` know only the Claude
  session id, so the record is kept by that.
