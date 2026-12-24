# A message read and not answered reminds the orchestrator a minute after its turn ends

Superseded by [the owner's acts remind in a minute, the rest in ten](2026-12-24-1322-the-owners-acts-remind-in-a-minute-the-rest-in-ten.md): every reminder waits out the turn and the minute after it, and one with no record of the turn goes as if it were over.

[An unread request re-wakes the orchestrator in 1 minute](2026-11-18-1400-an-unread-request-re-wakes-the-orchestrator-in-1-minute-and-stop-names-it.md), but once read, its wait was timed as any picked-up one: an hour. So a turn that read the owner's message and ended with no answer left it unanswered for that long. The owner picked a minute after the orchestrator stops (t1696-reminder, 12/23).

**Which waits.** A request wait (`WAIT_KINDS` request) that was read, on a task whose read message has no answer: the build's `workingOn`, which reads each message's stored state ([each message keeps one stored state](2026-12-23-2345-each-message-keeps-one-stored-state-until-it-is-answered.md)). A new task answered but not yet sorted keeps the hour.

**When the turn is over** is read from the session's own record (`hub/boards.mjs` `sessionTurn`): a status of `busy`, or `waiting` on a permission, is a turn going on, and any other ended when the record took it (`statusUpdatedAt`).

**Timing** (`waitsStep`). While the turn goes on, such a wait wakes nothing, however long the turn. Once it ends, the wait is due a minute after the later of the end and its last wake, again each minute after that, and on its own clock as an unread one is. The board checks once a minute and a session's status changes no file of the board, so the wake comes one to two minutes after the turn ends.

**With no record to read** (a session that isn't running, or one that writes none), the wait keeps the hour.
