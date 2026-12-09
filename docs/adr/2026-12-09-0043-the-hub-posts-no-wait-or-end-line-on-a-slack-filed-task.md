# The hub posts no wait or end line on a Slack-filed task

The hub's own Slack posts are status reactions, reviewers' digests and PR links, and the replies the orchestrator writes. It no longer posts "Waiting on owner to answer a question" when a Slack-filed task has an open question, or "Closed: <title>" / "Built and landed: <title>" when it is Done. Telling a Slack asker where their task stands is the board's orchestrator's call, through its own replies.

This replaces [a Slack-filed task tells its thread when it waits on the owner](2026-11-22-0100-a-slack-filed-task-tells-its-thread-when-it-waits-on-the-owner.md), the end line of [replies to a Slack message post into its Slack thread](2026-11-16-1700-replies-to-a-slack-message-post-into-its-slack-thread.md), and the wait line's fixed words in [a board post to the outside is a template](2026-12-08-2345-a-board-post-to-the-outside-is-a-template.md). The ✋ reaction on a message still reads an open question (`waitsOnOwner`).

`slack-threads.json` no longer gains `ends` or `waits`. Entries already there stay and are still read by `boardPosts`, so a line the hub posted earlier is not copied back onto its task as the requester's words.
