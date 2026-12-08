# A call that names a task is a record on its thread

[The hub and each board keep an audit log of the calls their code makes](2026-11-05-0913-the-hub-and-each-board-keep-an-audit-log-of-the-calls-their-code-makes.md) put every call in a board's or the hub's audit.jsonl, and nearly every entry named a task: the pull, builder pick, launches and their failures, reruns, restarts, the lander, pauses, permission denials, the hub's GitHub mark-ready and auto-merge, and its Linear moves. A task's record was split between its thread and a log no one read, kept 30 days, and most of that log was the same call repeated every tick.

Decision (the owner, on the grill of the task that added [each thread line names who acted](2026-12-07-2300-each-thread-line-names-who-acted.md)):

- A call the code makes on its own that names a task is a record on the task's thread, `{ts, kind: 'audit', call, result, reason, inputs, actor}`, written by `cards.mjs appendRecord` through `appendThreadLine`, which stamps who acted. It carries no `who`: no one speaks it, so unread counts, turns, answers and report timing never read it.
- A record is data only: `hub-lines.mjs RECORDS` (it and the wait-over record) never draws, and the page isn't told when one is written.
- A record is written when its call's outcome changes: while the call's newest record on the task reads the same result and reason, a repeat writes nothing, so a pass that finds the same thing each tick adds one record, not one a tick. A permission denial is the exception: each is written, however alike.
- A Linear move names a ticket, not one task: it is a record on the thread of every card carrying the ticket, its inputs naming the ticket and its cards.
- audit.jsonl keeps only board- and hub-wide calls; `audit()` refuses an entry that names a task. `board.mjs audit` prints the board's log, and `board.mjs audit <key>` the task's records, each naming who acted. There is no copy in both.
- Entries the board's log kept before this stay there until they age out, and `audit <key>` doesn't read them.
