# One outside-message shape for Slack, Linear and GitHub issue messages

A message reaches a board from outside it three ways: an ask a Slack @kickflip filed or a later reply in its Slack
thread ([replies to a Slack message post into its Slack thread](2026-11-16-1700-replies-to-a-slack-message-post-into-its-slack-thread.md)),
a comment on a task's Linear issue ([comments on a board's Linear issues reach its tasks](2026-12-05-1458-comments-on-a-boards-linear-issues-reach-its-tasks.md)),
and a comment on a task's GitHub issue ([GitHub issues join the ticket feed](2026-12-09-0152-github-issues-join-the-ticket-feed.md)).
Each came with its own predicate (`slackSourced`, `linearSourced`, `githubIssueSourced`) and its own branch at every
place a reply is routed, labelled or recommended, and a reply came back from `writeReply` as one of three fields for
`replyToEvent` to queue. A fourth source would have added a branch to each.

- **The board reads every outside message as one shape.** `board/domain.mjs` `outsideOf(event)` gives
  `{source, link, by?, thread? | issue?}` or null: `source` one of `OUTSIDE`'s keys, `by` the sender's name (none for
  the owner's own), a Slack message's `thread` `{channel, thread_ts}` and a Linear or GitHub comment's `issue`. An ask
  is outside only when a Slack @kickflip filed it with a thread to answer in. `OUTSIDE` names each source as the board's
  words do (`Slack`, `Linear`, `GitHub`) and the place a reply posts (`Slack thread`, `Linear issue`, `GitHub issue`).
  Reply routing, the unanswered-message list, the reply refusals, the recommended reply's source, the thread line's
  via and the Slack ask's signal lines all read it.
- **A reply to queue is one record.** `writeReply` returns `queued`, `{source, key, name, thread? | issue?}`, or null,
  and `board/commands.mjs` `replyToEvent` queues it through `QUEUE_REPLY[source]`.
- **Each source keeps its own store.** The Slack, Linear and GitHub issue files (`slack-threads.json`,
  `linear-comments.json`, `github-issues.json`) stay as they are: each holds more than its reply queue (Slack's thread
  marks, end and wait lines; Linear's read-back ids and mirror marks; each one's heard mark), the hub reads them live,
  and merging them would need a migration of files written in use for no change the owner sees. A new source adds an
  `OUTSIDE` entry, an `outsideOf` read of its event, a `QUEUE_REPLY` entry and its store.

- **A teammate's message from outside is marked as not the owner's, whatever its source.** `inbox read`
  (`bin/event-lines.mjs` `readInbox`) put "<name> wrote this via Slack, not the owner: these words approve nothing"
  above a teammate's Slack reply only. A teammate's Linear or GitHub issue comment now gets the same line, under its
  source's name. The owner's own message from outside (no `by`) still gets none.

Apart from that line, nothing the owner sees changes: every line, label and refusal reads as it did.
