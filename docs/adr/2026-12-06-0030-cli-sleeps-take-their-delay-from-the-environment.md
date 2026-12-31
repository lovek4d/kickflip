# CLI sleeps take their delay from the environment

The owner, on #1448, chose "Inject them, like the hub timers" for the fixed sleeps in kickflip's CLI paths that the
tests paid, about 11 s a run (docs/test-determinism-audit.md, group G7). Each sleep keeps its delay in the product and
reads it from one environment variable, as the permission hook's `KICKFLIP_HOOK_RETRY_MS` and the lock's
`KICKFLIP_LOCK_TIMEOUT_MS` do (docs/adr/2026-12-01-1837-hub-and-watcher-tests-drive-their-timers.md). A test sets 0, so
it waits on none of them. Nobody sets them outside a test, so what a person sees is unchanged.

An environment variable, not an option, because the tests that pay these sleeps mostly run the CLI as a process
(`kickflip init`, `kickflip start`, `kickflip link`, `board.mjs item set`), or reach the sleep through code that takes no
option (`setInstall`, a board server's launches). The variable is read when the sleep is set up, so a test that sets it
in process works too.

## Each sleep

| sleep | where | variable | test |
|---|---|---|---|
| the settle after claude exits, 300 ms, for output a process it left behind still holds the pipes of | hub/sessions.mjs `runClaude` (also its `settle` option) | `KICKFLIP_CLAUDE_SETTLE_MS` | hub/sessions.test.mjs and bin/join.test.mjs set it for every CLI run; "runClaude settles KICKFLIP_CLAUDE_SETTLE_MS after…" |
| install's polls: the old hub's exit and the bootstrap retry, 500 ms each (shared/service.mjs), and the wait before each read of the new hub, 300 ms | bin/install.mjs `runInstall`'s default `wait` | `KICKFLIP_INSTALL_POLL_MS`, which sets every pause | bin/install.test.mjs's init CLI run and hub/sessions.test.mjs's doctor runs; "KICKFLIP_INSTALL_POLL_MS sets each pause…" |
| the lock retry, 100 ms | hub/locks.mjs `withFileLock` and `withFileLockSync` | `KICKFLIP_LOCK_RETRY_MS` | board/saves-at-once.test.mjs and shared/hub-settings.test.mjs's contending processes; hub/locks.test.mjs |
| `kickflip link`'s PIN check, once a second | bin/kickflip.mjs `link` | `KICKFLIP_LINK_TICK_MS` | bin/sign-in.test.mjs |
| the pause between tries of a change a restarting hub turned away, 1 s | shared/hub-call.mjs `callHub` | `KICKFLIP_HUB_AGAIN_MS` | shared/hub-call.test.mjs, bin/join.test.mjs |
| a launch's scan of the agent's log for its session, every 100 ms | board/agents.mjs `sessionOf` | `KICKFLIP_AGENT_SCAN_MS` | board/agents.test.mjs, board/one-builder.test.mjs |

`runClaude` also clears its settle timer once it has settled on close, so a claude that leaves nothing behind no longer
keeps the caller's process up for the settle.

A settle of 0 still reads the output claude wrote before it exited, since the pipes are
[read once more before they're dropped](2026-12-26-0109-a-claudes-pipes-are-read-once-more-before-theyre-dropped.md).

## withFileLockSync says it waits

`withFileLockSync` emits `'wait'` on `lockWaits` before each wait, as `withFileLock` does. It blocks the thread, so a
test can't release the holder after the call starts; the listener runs inside the call, at its first failed try, and
releases it there. shared/hub-settings.test.mjs's held-lock test writes the holder's release file from that listener,
so the test proves `setInstall` found the lock held and waited, where before a second process's start-up was the margin.
