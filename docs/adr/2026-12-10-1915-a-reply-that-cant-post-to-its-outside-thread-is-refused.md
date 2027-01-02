# A reply that can't post to its outside thread is refused

Amended by [a landed task that still waits on you counts as open everywhere](2027-01-01-1656-a-landed-task-that-still-waits-on-you-counts-as-open-everywhere.md): a reply on one posts.

A teammate's @kickflip DM was filed as a task, which closed Done. A day later Slack intake filed the same message again,
it became a second task, and that task was folded into the first. `reply` to the folded ask printed "reply written",
but nothing reached Slack: a reply on a Done task was written and never queued, as
[Replies to a Slack message post into its Slack thread](2026-11-16-1700-replies-to-a-slack-message-post-into-its-slack-thread.md)
decided. The orchestrator believed it had answered, and the asker heard nothing.

- **A reply to a message from outside the board (Slack, a Linear or GitHub issue) whose task is Done is refused,
  with nothing written.** It names the task and says why: answer the asker there by hand, or the owner's Reopen opens
  the task to post again. A folded ask's task is the one it was folded into
  ([A folded Slack ask keeps its thread as a reply target](2026-11-22-2200-a-folded-slack-ask-keeps-its-thread-as-a-reply-target.md)),
  so a reply to it on an open task still queues to the ask's own Slack thread and shows on that task's thread. This
  replaces the earlier ADR's "a reply written on a Done card is not queued". A reply to a Linear comment with Mirror
  Linear issues on is exempt: the mirror copies it as it copies every line.
- **Slack intake never files a message twice.** Its own record keeps each filed thread for 30 days, after which, or
  when that record is lost, a match could be filed again. Intake now also reads every board's asks routed from Slack,
  every day kept (`board/slack-store.mjs` `filedSlackAsks`), and skips a match whose thread or permalink one of them
  came from, whatever its task became. The run names each such skip as "a thread already filed" in the hub log. A later
  message in a thread an open task owns is that task's, copied onto it by `followSlackAsks`.
