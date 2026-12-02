# Hub and watcher tests drive their timers

The owner, on #1312: "explore other timers to inject as well, we should never be testing natural timers". No hub,
watcher or hook test waits out a product timer. Each timer it meets is set by the test, or fired by it, instead.

## What each timer takes

| timer | where | what the test does now | test |
|---|---|---|---|
| close()'s grace before SIGKILL, 5 s (`KILL_AFTER`) | hub/hub.mjs close() | `startHub({ killAfter })` sets it. boards.test's hub passes 0, and its last test checks the stubborn site's `ignored SIGTERM; killing it` line | hub/boards.test.mjs, "stopping the hub stops every site" |
| the restart backoff, 1 s doubling to 60 s | hub/hub.mjs start(), portFree() | `startHub({ backoff })` sets it as a function of the exits in a row. The tests pass `() => 0` | hub/restart-board.test.mjs (Restart), hub/reconcile-probes.test.mjs (an exited server starts again) |
| the permission hook's retry, 2 s (`RETRY_MS`) | hub/permission-hook.mjs | `KICKFLIP_HOOK_RETRY_MS` sets it, as `KICKFLIP_LOCK_TIMEOUT_MS` sets the lock wait. The test that restarts the hub under a waiting hook sets 0 | hub/prompts.test.mjs, "a session that owns no board" |
| appendEvent's answer limit, 30 s | hub/boards.mjs appendEvent | `appendEvent(…, { signal })` takes the abort signal (by default `AbortSignal.timeout(timeout)`). The slow board's request handler aborts it with a TimeoutError | hub/boards.test.mjs, "an event for a board that is down" |
| the watcher's 2 s pass and 2 s batch | bin/wait-events.mjs watch() | the test runs `watch()` in process with a `sleep` that returns at once and a session that never dies | hub/boards.test.mjs (the Repo fetch link), hub/close-board.test.mjs (reopen rewinds) |
| the same 2 s pass, before `checks >= 1` | bin/wait-events.mjs watch() | nothing to inject. watch() takes SIGTERM before it writes its pid, so the test waits on the pid alone | bin/wait-events.test.mjs, "a watcher stopped by SIGTERM" |

`killAfter` is close()'s grace only. stop(), the group-exit wait and the stray-port wait keep the 5 s `KILL_AFTER`. A test
hub that SIGKILLs every stop at once would cut a board server's own shutdown short in the tests that stop one and go
on.

## What stays

- Polls on a real state cost only that state's own time plus one interval, as docs/test-determinism-audit.md's
  "Waits that cost only their state's own time" lists. They include the hub's group-exit and port-free polls and the
  250 ms poll in `serverAnswers` that a Restart makes until the new server answers.
- The other timers hub, bin and shared tests meet belong to their own fix groups in the audit: Chrome's quit timer
  (G1), stub sleeps and stand-ins (G5), and fixed sleeps in CLI paths and locks (G7). `withFileLockSync`'s 100 ms
  nap (hub/locks.mjs) sits with G7's lock retry.
- A sweep of the product timers in hub/, bin/ and shared/ found no other timer that a test there waits out. Each one
  is injected already (sessions' tmux sleep, restartBoard's poll, try's group grace, the stream's settle), never
  reached (push's lock retry, startedId), or a limit that fires only on failure.

Supersedes the last line of docs/adr/2026-11-13-2215-the-watcher-runs-in-process-on-an-injected-sleep.md:
hub/close-board.test.mjs no longer spawns the watcher.
