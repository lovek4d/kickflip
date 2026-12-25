# Test determinism audit

The owner's rules: "load should simply not impact tests, they should be deterministic", and "we should not have any timer based tests in main suite, that should be a perf bench specific action". On #1300: "im still not super comfortable with having 12s limits in tests, it will take forever to run the tests".

This report lists every place a main-suite test still waits on real time, how many seconds each costs a run, and the seam that would remove it, ranked by the time at stake. It is a snapshot of main at 62747f59; line numbers are from that commit. The guard `board/timer-free.test.mjs` holds each test file to the timer waits it has (docs/adr/2026-11-13-2130-the-main-suite-holds-no-new-timer-waits.md); its counts match every file on 62747f59, so none dropped. Most of what is listed here sits where the guard can't see it: in the code under test, in stub scripts, and in shared helpers.

The first audit (card #652, at af1979bd) and its fix tasks F1 to F10 have all landed; its findings and per-file tables are in this file as of 62747f59 (`git show 62747f59:docs/test-determinism-audit.md`). Where each fix task went is under [The first audit's fix tasks](#the-first-audits-fix-tasks).

## How the numbers were taken

- **A test's time** is its `duration_ms` in the 7 full-suite land logs of 12/01 (`~/.claude/kickflip/logs/land-*.tap` with over 2,700 tests), as best / median of the 7. The host's load ran 5 to 31 on 10 cores throughout (`host-load.jsonl`), so every one is provisional. Summed over all tests, one run takes 1,158 s at each test's best and 2,011 s at its median.
- **A wait's seconds** are read from the code: the constant it waits out, times how often the test meets it, on an idle host. A wait the test meets only when the host is slow counts 0.
- **Slot seconds** are seconds a test file holds one of the run's parallel slots (`--test-concurrency` is half the cores, board/worktree.mjs). A run with every slot full turns 5 slot seconds into about 1 s of wall time.
- **CPU** is not measured: a builder runs no test set but its own, and host-load.jsonl samples `ps` every 15 s, too coarsely for one test. It is judged from what the wait does. A sleep, a poll every 20 ms or more, and a timer the code waits out all cost about no CPU; they cost wall time and a slot. Rows that spin or spawn while they wait say so.
- **One measurement:** the Chrome quit timer (row 1) was timed on the real helper, `startChrome` then `stop()`, three runs at load 7: the process exited 3.2, 4.6 and 4.5 s after `stop()` resolved, held by one Timeout. Provisional, taken while the host was busy.

A row marked (done) no longer costs its seconds; its fix is named under [Fix groups](#fix-groups).

**Kinds**: SLEEP (a fixed sleep in the test or its stub), NEGATIVE-SLEEP (sleeps, then asserts something did not happen), POLL (until a state appears; costs only that state's own time plus one interval), LIMIT (the test needs a time limit to fire), PRODUCT-TIMER (a timer in the code under test that the test waits out).

**Seams**: S1 an injected clock or timer option, or `t.mock.timers`; S4 an injected runner; S5 a stand-in that signals or blocks until the test releases it; S6 await the event, with no timer; S8 delete the wait.

## What the audit found

**The time is in a few product timers, not in the tests' own sleeps.** The guard counts 78 timer waits on 62747f59. About half are no wait (timestamps as data, injected clocks, limits that never fire), and the rest cost about 18 s a run. The other ~180 s are waits the guard can't see: timers in the code under test that the tests wait out (Chrome's quit timer, the board server's change debounce, the watcher's 2 s passes, the hub's kill grace and restart delay), limits passed as strings in env, and `sleep 1` in a stub script.

**Real-time waits cost wall time and slots, not CPU.** Every row below is an idle wait except two small ones (rows 22 and 26). Removing them all shortens the suite's run and frees its slots, but saves almost none of the compute #1295 measured, which goes to git, spawned processes and Chrome.

**Totals, per full run, on an idle host:**

| group | slot seconds | rows |
|---|---|---|
| G1 Chrome's quit timer holds each Chrome file's process | ~110 (24 files × ~4.5 s) | 1, 2 |
| G2 the board server's 100 ms change debounce, met by every `settled()` | 22 to 44 | 3 |
| G3 run limits that must fire | 15 (plus #1300's 9) | 6, 7, 9, 13 |
| G4 the hub's kill grace, restart delay and hook retry | 12 | 5, 11, 15, 17, 21 |
| G5 stub sleeps, fixed-time stand-ins and negative sleeps | 14 | 4, 14, 18, 19, 22, 24, 25, 26, 27 |
| G6 the watcher CLI's 2 s passes | 10 | 8, 10, 16 |
| G7 fixed sleeps in CLI paths and locks | 11 | 12, 20, 23, 28, 29, 30 |
| **all** | **~200 to 220** | |

G1 sits outside every test's `duration_ms`, after a file's last test. The other groups come to about 84 to 106 s, 7 to 9% of the suite's summed test time at its best (1,158 s). With 5 slots full, all groups together come to about 40 s of a full run's wall time.

## Every wait, ranked

Seconds per run on an idle host, from the code. "Test time" is the test's best / median in the land logs.

| # | the wait | tests (test time, s) | s per run | kind | what it waits for | seam, and whether its injection point exists | CPU |
|---|---|---|---|---|---|---|---|
| 1 | shared/chrome.mjs:44, `sleep(QUIT_WAIT_MS)` (5000, :31) raced against Chrome's exit and never cleared | every file that stops a Chrome: the 23 that use `sharedChrome` (its after() hook, shared/test-helpers.mjs:372) and shared/chrome.test | ~4.5 per file after its last test (measured, provisional), ~110 slot s | PRODUCT-TIMER | nothing: Chrome has exited, the ref'd timer keeps the file's process alive until it fires | S6: clear the timer once Chrome exits (an AbortSignal to `sleep`). No option needed | idle (fixed: the timer is aborted once the process exits; a chrome.test check shows the process ending under 2.5 s after stop, 4.7 s before, provisional on a busy host) |
| 2 | board/render-check.mjs:116, `sleep(4000)` raced against the base server's exit, never cleared | board/render-check.test.mjs:100 (1.8 / 3.2) and every render-check run that stops a base server | up to 4 after the file's last test | PRODUCT-TIMER | nothing once the server has exited | S6, as row 1 | idle (fixed: the timer is aborted once the process exits; a chrome.test check shows the process ending under 2.5 s after stop, 4.7 s before, provisional on a busy host) |
| 3 | board/server.mjs:1015, the change debounce `CHANGE_QUIET` (100 ms, :994); `settled()` (:504) and `close()` wait it out after each change | every in-process board server test: headless (16 tests, 5.6 to 11 s together), server-stale (8, 9 to 19 s), server (12, 5 to 10 s), one-builder 57, arch-review, done-archive, schedules-server, sign-in, write-notify, server-merge | 0.1 to 0.2 per settle; 22 to 44 over the run (server-stale 300 alone 2.4 to 4.8) | PRODUCT-TIMER | the debounced change pass, so a burst of writes sends one signal | S1 done: `startServer` takes `changeQuiet` (board/server.mjs:486, default 100) and `startBoard` passes 0 (docs/adr/2026-12-02-0300-board-server-tests-set-the-change-quiet-window-to-zero.md) | idle |
| 4 | hub/leftovers-hub.test.mjs:31, stub git `sleep 1` before every git | hub/leftovers-hub.test.mjs:14 (9.7 / 11.4) | ~7 (7 gits × 1 s) | SLEEP | a sweep slow enough that a request lands mid-sweep | S5: the stub's first git blocks on a release file the test removes once the hub answered; one held git proves it | fixed (the stub git waits on a hold file the test removes once the hub answered; hub/leftovers-hub.test.mjs 10.8 s to 5.2 s, provisional on a busy host)   |
| 5 (done) | hub/hub.mjs:1015, `KILL_AFTER` (5000, :485) before SIGKILL at hub close | hub/boards.test.mjs:1126 (5.4 / 5.6) | 5 | PRODUCT-TIMER | a site that ignores SIGTERM, killed at the grace's end (the test's subject) | S1: `startHub` (hub/hub.mjs:439) takes `killAfter`; it takes `now` only today | idle |
| 6 (done) | board/suite-run.test.mjs:89, `fileLimit: 4000` must fire, plus a real `ps` cut at an eighth of it (board/exit-with-run.mjs:40) | board/suite-run.test.mjs:80 (5.3 / 5.7) | 4.5 | LIMIT | held, stalled and stuck files named at the per-file limit | S5: a trigger exit-with-run.mjs fires on, as `nodeTests` takes `cutoff` (#1274); only `KICKFLIP_TEST_FILE_LIMIT` exists (exit-with-run.mjs:22) | idle (fixed: the limit runs on a clock the test moves, #1300) |
| 7 (done) | board/suite-run.test.mjs:124, `KICKFLIP_TEST_FILE_LIMIT: '4000'` plus the 0.5 s `ps` cut | board/suite-run.test.mjs:116 (4.7 / 4.7) | 4.5 | LIMIT | a file whose ps never answers still fails at its limit | S1: a lower limit (one file, nothing races it), e.g. 400 ms; the env exists | idle (fixed: the limit runs on a clock the test moves, #1300) |
| 8 (done) | bin/wait-events.mjs:191 and :217, the CLI watcher's 2 s pass and 2 s batch | hub/boards.test.mjs:602 (6.3 / 7.3) | 4 | PRODUCT-TIMER | the watcher printing the Repo fetch link line | S1: run `watch({sleep})` in process (bin/wait-events.mjs:153), as wait-events.test does; the CLI has no option | idle |
| 9 | board/suite-run.test.mjs:70, `testLimit: 2000` must fire, and the stand-in's `setTimeout(r, 4000)` (:66) keeps the file 2 s past it | board/suite-run.test.mjs:62 (4.5 / 4.7) | 4 | LIMIT + SLEEP | node's own per-test timeout, and the next file still runs | S8 for the 2 s tail (a test that never settles, on an unref'd handle); the limit stays: it is node's flag, and :69 already checks `testArgs` passes it | idle |
| 10 (done) | bin/wait-events.mjs:191 and :217 | hub/close-board.test.mjs:254 (4.6 / 5.3) | 4 | PRODUCT-TIMER | a reopened board's watcher replays from the rewound cursor | S1 as row 8 | idle |
| 11 (done) | hub/hub.mjs:660, `nextStart = clock() + 1500` after an entry changes, polled every 250 ms (:626) | hub/restart-board.test.mjs:65 (6.5 / 8.7) | ~3.5 (2 restarts) | PRODUCT-TIMER | the hub's restart delay before the new server starts | S1: the test passes `startHub` a `now` it moves (it takes one, hub/hub.mjs:439); the 250 ms poll needs a timer option too | idle |
| 12 (done) | shared/service.mjs:109, bootstrap retried 5 times 500 ms apart (`POLL_MS`, :48) | bin/install.test.mjs:338 (6.9 / 8.0), macOS only | 4 (2 runs × 4 × 0.5) | PRODUCT-TIMER | `kickflip init` with no launchctl on PATH fails after its retries | S1: the CLI passes no `wait` (bin/kickflip.mjs:622); `runInstall` takes one (bin/install.mjs:163), unreachable through the CLI | idle (fixed: the CLI run sets `KICKFLIP_INSTALL_POLL_MS` to 0) |
| 13 (done) | board/repo-tests.test.mjs:86, `limit: 2000` must fire (board/worktree.mjs:443) | board/repo-tests.test.mjs:82 (2.5 / 3.0) | 2 | LIMIT | a test script still running at the limit is killed with its group | S5: `inGroup` takes `cutoff` (board/worktree.mjs:418); `scriptTests` (:495) and `repoRun` don't pass it on | idle (fixed: the limit runs on a clock the test moves, #1300) |
| 14 | hub/restart-port.test.mjs:41, the stand-in's child lingers `LINGER_MS` (1500, :13) after SIGTERM | hub/restart-port.test.mjs:15 (4.5 / 5.0) | 1.5 | SLEEP | a port still held past its leader's exit | S5: the lingering child exits when the test releases it, after its `held` check (:64) | fixed (the lingering child exits when the test writes a release file, after its `held` check)  |
| 15 (done) | hub/permission-hook.mjs:59, `RETRY_MS` (2000, :14) | hub/prompts.test.mjs:438 (3.1 / 4.1) | 2 | PRODUCT-TIMER | the hook polling the restarted hub after the old one cut its long poll | S1 through the hook's preload (hub/prompts.test.mjs:23); `RETRY_MS` is not settable | idle |
| 16 (done) | bin/wait-events.mjs:191, one 2 s pass before `checks >= 1` | bin/wait-events.test.mjs:236, in :232 (2.4 / 2.8) | 2 | PRODUCT-TIMER (through a POLL) | the SIGTERM handler, installed before the pid is written (:171, :174) | S8: wait on the pid alone, as :208 does | idle |
| 17 (done) | hub/hub.mjs:587, first restart backoff 1000 ms (:596) | hub/reconcile-probes.test.mjs:36 (1.3 / 1.5) | 1 | PRODUCT-TIMER | the hub restarting an exited server | S1: the hub's timers mocked; `now` alone doesn't move a timer | idle |
| 18 | board/prototype-phone.test.mjs:69 and :108, the probe's `setTimeout(…, 800)` | board/prototype-phone.test.mjs:94 (4.9 / 5.8), :104 (1.8 / 2.8) | 1.6 | SLEEP | the option rendered before it is measured | S6: await `PrototypeKit.drawn` (board/public/prototype-kit.js:177), as board/render-check.mjs:33 does; :104 needs load and one frame | fixed (the probe awaits `PrototypeKit.drawn` and two frames; the viewer page, whose option is in its frame, awaits the frames only)  |
| 19 | board/land-queue.test.mjs:23, :24, :35, :36, :40, :162, :163, :168 | land-queue 19, 32, 159 (0.3 to 0.4 each) | 1.3 | SLEEP | a land holding the lock while others queue | S5: release from the waiter's `onWait` (board/worktree.mjs:648), as the file's tests at :229 and :258 already do | fixed (each holder releases from the waiter's `onWait`, or when the joiner has joined; the file's land-queue tests run in under 0.1 s each)  |
| 20 (done) | hub/sessions.mjs:261, a ref'd 300 ms timer after the fake `claude` exits | hub/sessions.test.mjs 267, 288, 305 (×3), 328, 924 (×2); bin/join.test.mjs 250, 289, 306 | 3.6 (12 × 0.3) | PRODUCT-TIMER | output after exit from a grandchild that holds the pipes, as sessions.test.mjs:59's stand-in does | S8 in the product: clear the timer in `done()`; or S5 on the test side: sessions.test.mjs:59's stand-in with `stdio: 'ignore'` | idle (fixed: the CLI runs set `KICKFLIP_CLAUDE_SETTLE_MS` to 0, and `done()` clears the timer) |
| 21 (done) | hub/boards.test.mjs:136, `appendEvent` with `timeout: 300` must fire | hub/boards.test.mjs:122 (0.4 / 0.4) | 0.3 | LIMIT | a server that never answers is given up on | S1: a smaller value; the option exists (hub/boards.mjs:233) | idle |
| 22 | board/board-land.test.mjs:491, a 100 ms busy loop after each of 5 commits | board/board-land.test.mjs:485 (0.9 / 1.3) | 0.5 | NEGATIVE-SLEEP | no maintenance file appears in .git/objects | S8: assert `maintenance.auto` is false in the scratch repo (board/board-fixture.mjs:172) | fixed (the test asserts `maintenance.auto` is false, so nothing spins)  |
| 23 (done) | hub/locks.mjs:35, a fixed 100 ms retry while the lock is held | board/saves-at-once.test.mjs, many processes running item set (2.1 / 4.0), shared/hub-settings.test.mjs:65 (1.5 / 1.5) | ~1.5 | PRODUCT-TIMER | lock contention, the tests' subject; each waiter idles up to 100 ms though the holder frees it in about 1 ms | S6: wake on release (watch the lock folder); `withFileLock` takes `wait` (hub/locks.mjs:24), unreachable from the CLI and `update()` | idle; the CPU is the 12 spawns (fixed: the contending processes set `KICKFLIP_LOCK_RETRY_MS` to 0; hub-settings' held-lock test releases from `withFileLockSync`'s first wait) |
| 24 | shared/hub-settings.test.mjs:125, the holder child's `Atomics.wait` 500 ms | shared/hub-settings.test.mjs:121 (0.9 / 0.9) | 0.5 | SLEEP | a live holder releases after a nap, so `setInstall`'s blocking wait is proven | S5: the holder releases on a file a second process writes | fixed (the holder releases on a file a second process writes; the file's wall time is node's start-up, about 1 s) |
| 25 | board/agents.test.mjs:107, `setTimeout(r, 200)` | board/agents.test.mjs:94 (0.7 / 0.9) | 0.2 | NEGATIVE-SLEEP | no scan throws once the log folder is gone | S8: `finish()` clears the scan before `launchAgent` resolves (board/agents.mjs:47), so none can run after the rm | fixed (the 200 ms nap is gone) |
| 26 | board/server-stale.test.mjs:354, `until` that runs `board.minute()` each round | board/server-stale.test.mjs:300 (7.2 / 12.3) | 0.3 to 1 | POLL | the fake builder relaunched once, then handed back; `settled()` can't see a process exit | S4: the launcher `startServer` takes (board/server.mjs:486) reports the exit | **busy**: minute passes and fake `claude` spawns while waiting (unchanged: a builder-exit wait would add a timer wait of its own) |
| 27 | board/headless.test.mjs:1213, `setTimeout(resolve, 50)` | board/headless.test.mjs:1206 (0.1 / 0.1) | 0.05 | SLEEP | `stopAgents`' SIGKILL timer (`killAfter: 10`) has fired | S1: mock setTimeout and tick 10; `killAfter` exists (board/headless.mjs:362) | fixed (setTimeout mocked, ticked 10) |
| 28 (done) | bin/kickflip.mjs:1004, `kickflip link` re-reads the PIN once a second | bin/sign-in.test.mjs:48 (1.4 / 1.8) | 1 | PRODUCT-TIMER | the PIN the test redeemed in process | S6: watch the sign-in file; the tick has no option | idle (fixed: the test sets `KICKFLIP_LINK_TICK_MS` to 0) |
| 29 (done) | bin/install.mjs:193, `wait(300)` before the first hub status read | hub/sessions.test.mjs:217 (1.6 / 1.8) | 0.6 (2 runs) | PRODUCT-TIMER | a newly installed hub to answer; the fake answers at once | S8 in the product: read first, sleep only on a miss | idle (fixed: the doctor runs set `KICKFLIP_INSTALL_POLL_MS` to 0) |
| 30 (done) | board/agents.mjs:52, the first session scan 100 ms in | board/agents.test.mjs:94, board/one-builder.test.mjs:57 (4.3 / 5.1) | 0.2 | PRODUCT-TIMER | the session id in the agent's log | S6: scan once at once, then on each change; one-builder can pass the in-process launcher instead (S4, board/server.mjs:486) | idle (fixed: both files set `KICKFLIP_AGENT_SCAN_MS` to 0) |

Excluded: board/suite-run.test.mjs:104 (8.4 / 9.7, 9 s of 3 s steps under a 7 s limit), decided on #1300; (done) it runs on a clock the test moves.

### Waits that cost only their state's own time

These poll every 20 to 250 ms for a state the test needs, and fail only at a ceiling a slow host never reaches. Each costs at most one interval past the state; together about 2 to 3 s a run. No fix is worth a card on its own.

- `until` (shared/test-helpers.mjs:65, every 20 ms): bin/wait-events 208; board/agents 106; board/board-builder-done 299 and 335 (the state already holds when they start: S8); board/orchestrator-stops 225; board/server 81; board/suite-run 59 and 156; Chrome's `probe` (shared/test-helpers.mjs:380) in 7 Chrome tests.
- The try manager's group-gone poll (hub/try.mjs:124, 20 ms) in every try test that stops a run, its port probe (hub/try.mjs:627, 250 ms) in try 165 and try-main 18 and 77, and its relay's listen retry (hub/try.mjs:113, 250 ms) in try 871.
- The hub's group-exit poll (hub/hub.mjs:507, 50 ms) and port-free poll (:539, 100 ms): hung-server, stale-board, restart-board, prompts 464.
- Chrome's start, a 100 ms poll for its port file (shared/chrome.mjs:67), and its group reaping (:64, 20 ms), in every Chrome file.
- Stand-ins that poll for a release file every 20 ms: hub/try.test.mjs:34, :237, :473, :622, :625; hub/try-fixture.mjs:49's 5 ms lock retry.
- board/headless.mjs:395 (`stopRuns`, 50 ms) in board/runs.test.mjs:111; board/exit-with-run.mjs:11 (the run-alive check, 1 s) in board/suite-run.test.mjs:307; hub/new-board.test.mjs:193 (5 ms); land-queue 247 (20 ms); shared/chrome.test.mjs:88 (100 ms, up to 5 s only while another Chrome's clone is being removed).

### Guard counts that are no wait

The guard counts by pattern, so it counts these too: timestamps built from `Date.now()` as data (hub/boards 38, hub/new-board 112, 269, 284, 661, hub/sign-in 165, hub/views 592, shared/owner-sign-in 18, hub/presence 12 to 15), injected clocks and sleeps (hub/boards 291, hub/locks 32, hub/readiness 70, board/ui 1311 and 1347, board/view 3313), limits that never fire or are data (.kickflip/build 56, bin/wait-events 45 and 106, board/board-builder 587, board/test-cut-off 11 and 20, hub/close-board 132), keep-alive stand-ins (hub/restart-board 35 and 75, hub/sessions 59), a one-macrotask `setTimeout(0)` (board/prototype-switcher 150), a local `until` that builds taps (board/domain 1424), and a 20 ms gap that splits stderr chunks (hub/repos 328). shared/test-helpers.test.mjs's 5 test `until` itself (0.4 s) and go when `until` does.

## Fix groups

Ranked by slot seconds saved per hour of work. Each changes no behaviour a person sees unless it says so.

1. **G1, Chrome's quit timer** (rows 1 and 2), ~110 slot s: clear the race's timer once the process has exited, in shared/chrome.mjs and board/render-check.mjs. Two lines each. Then time one Chrome file's exit before and after on a quiet host.
2. **G2, the board server's debounce** (row 3), 22 to 44 s: `startServer` takes the quiet window and the board fixture passes 0, or `settled()` runs a pending change pass at once. A burst of writes in a test then sends one signal per write; tests that count signals are checked.
3. **G6, the watcher CLI** (rows 8, 10, 16), 10 s: boards 602 and close-board 254 run `watch()` in process with an instant `sleep`; wait-events 232 waits on the pid. Done: docs/adr/2026-12-01-1837-hub-and-watcher-tests-drive-their-timers.md.
4. **G3, run limits** (rows 6, 7, 9, 13), 15 s: exit-with-run.mjs fires its per-file limit on a trigger the test pulls, as `nodeTests`' `cutoff` does (docs/adr/2026-11-30-1651-cutoffs-are-decided-from-numbers-and-fired-by-a-trigger.md); suite-run 116 lowers its limit; repo-tests 82 passes `cutoff` through `scriptTests`; suite-run 62's stand-in never settles. #1300's test belongs with it. Done for rows 6, 7 and 13 and #1300's test, on a clock the test moves rather than a trigger (docs/adr/2026-12-04-1350-the-test-limits-are-tested-on-a-clock-the-test-moves.md); row 9 is left.
5. **G4, hub timers** (rows 5, 11, 15, 17, 21), 12 s: `startHub` takes `killAfter` and runs its restart timers on mockable timers; the permission hook's retry is set through its preload. Done: `startHub` takes `killAfter` (close()'s grace) and `backoff`, the hook's retry is set by `KICKFLIP_HOOK_RETRY_MS`, and `appendEvent` takes a `signal` the test fires (docs/adr/2026-12-01-1837-hub-and-watcher-tests-drive-their-timers.md). Row 11's 250 ms poll stays: it polls for the new server to answer.
6. **G5, stub sleeps and stand-ins** (rows 4, 14, 18, 19, 22, 24, 25, 26, 27), 14 s, test side only: leftovers-hub's stub git holds one call until released; restart-port's linger, land-queue's holders and hub-settings' holder release on a signal; prototype-phone awaits `drawn`; board-land 485 and agents 94 drop their negative sleeps; server-stale 300's launcher reports the builder's exit.
7. **G7, fixed sleeps in CLI paths** (rows 12, 20, 23, 28, 29, 30), 11 s: product changes. The 300 ms after-exit timer in hub/sessions.mjs is cleared once the child has closed; install reads the hub before it sleeps; the lock retry wakes on release; `kickflip link` watches the sign-in file. Each changes how a CLI behaves on a slow host, so each says so in its ADR. Done another way: each sleep keeps its delay and takes it from an environment variable the tests set to 0 (docs/adr/2026-12-06-0030-cli-sleeps-take-their-delay-from-the-environment.md).

## The first audit's fix tasks

| task | landed as |
|---|---|
| F1, F1a to F1c, the board server in process | docs/adr/2026-11-13-2210-the-board-server-starts-in-process-and-tests-await-settled.md, docs/adr/2026-11-14-0013-server-test-runs-its-board-and-watchers-in-process.md, docs/adr/2026-11-14-0009-the-board-server-takes-the-launcher-its-tests-pass.md |
| F2, the hub in process | docs/adr/2026-11-13-2230-the-hub-starts-in-process-for-its-tests.md |
| F3, an injected launcher | docs/adr/2026-11-14-0009-the-board-server-takes-the-launcher-its-tests-pass.md |
| F4, the try manager settles | docs/adr/2026-11-13-2215-the-try-manager-settles-and-takes-a-runner.md |
| F5, wait-events in process | docs/adr/2026-11-13-2215-the-watcher-runs-in-process-on-an-injected-sleep.md |
| F6, ps, locks and push take their runner | docs/adr/2026-11-13-2223-ps-locks-push-and-the-store-waits-take-their-runner.md |
| F7, renderers take `now` | docs/adr/2026-11-13-1417-ui-tests-freeze-date-in-their-sandbox.md |
| F8, test-side clean-ups | be84ba82; the cutoff trigger in docs/adr/2026-11-30-1651-cutoffs-are-decided-from-numbers-and-fired-by-a-trigger.md |
| F9, product time limits | docs/adr/2026-11-13-2230-kickflip-waits-for-a-slow-hub.md, docs/adr/2026-11-13-2231-build-targets-wait-on-git.md, docs/adr/2026-11-13-2232-the-permission-hook-waits-for-a-slow-hub-to-take-its-prompt.md, docs/adr/2026-11-13-2233-render-check-reads-a-page-once-it-has-drawn.md, docs/adr/2026-11-13-2234-a-limit-a-person-sees-stays-and-its-test-passes-the-runner.md |
| F10, the perf bench | docs/adr/2026-11-13-2330-timing-checks-run-in-npm-run-bench-outside-the-main-suite.md |
