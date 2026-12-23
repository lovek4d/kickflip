# The watcher runs in process on an injected sleep

`bin/wait-events.mjs` exports `watch({ route, session, sleep, sessionGone, log, pid, links })`. Its 2 s poll and 2 s
batching window run on `sleep(ms)`, the death of the launching session is `sessionGone()`, and what it prints goes
through `log`. The command line only builds the real `sleep`, the `ps`-backed `sessionGone` and `process.pid`, and
exits with the code `watch` returns.

wait-events.test drives `watch` in the test process on a clock the test turns, so a test that needs "the watcher has
polled and woke nothing" takes a step instead of waiting 2.5 s. The tests of the real process chain (a session that
dies, a stalled `ps`, a second watcher stopping the first) still spawn the watcher.

Each poll that finds nothing to wake for adds a `checks` count to watcher.json, which those spawned tests await
instead of a timer.

The watcher tests in board/server.test.mjs and hub/close-board.test.mjs spawn the real script against a real board
server and stay as they are.

hub/close-board.test.mjs and hub/boards.test.mjs now run `watch` in process too (docs/adr/2026-12-01-1837-hub-and-watcher-tests-drive-their-timers.md).

Amended 2026-12-22: the 2 s batching window is gone, and `hear` starts a look as a log is written ([the orchestrator hears a message at once, the current task's first](2026-12-22-1800-the-orchestrator-hears-a-message-at-once-the-current-tasks-first.md)).
