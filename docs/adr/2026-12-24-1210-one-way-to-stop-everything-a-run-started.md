# One way to stop everything a run started

Status: accepted (lovek4d/kickflip#1979, owner 12/24)

Amends:

- [The orchestrator stops the board's own runs](2026-11-05-1809-the-orchestrator-stops-the-boards-own-runs.md): what a
  stop takes is known by session too, and `stopRuns` is now `stopAll`.
- [A hub that died hard stops its leftover try servers at startup](2026-11-09-1900-a-hub-that-died-hard-stops-its-leftover-try-servers-at-startup.md):
  the sweep finds a build's leftovers once its group is gone.
- [One heavy job runs at a time on the host](2026-12-24-0130-one-heavy-job-runs-at-a-time-on-the-host.md): a `turn`
  command that ends by itself leaves nothing running before the next in line starts.

## Context

A Build was stopped by its process group. Xcode's build service and its compiler each start a group of their own, so
they ran on after a Kill or a hub restart, beside the next build and in the same folder. A test run cut off at its limit,
and a tap that ended a builder, missed the same processes. The board's own stops followed parents, which finds those, but
loses any whose parent has ended.

## Decision

- **A run's processes are known by session, group and parent together.** kickflip starts each run detached, so its first
  process leads a session numbered by its pid, which is already on record. What it starts inherits the session, in
  whatever group and whether or not its parent still runs. A parent chain adds what made a session of its own, such as
  the shell commands Claude Code runs.
- **`shared/process-tree.mjs` is the one way to stop a run**: `startedBy(leaders)` finds the processes and
  `stopAll(leaders)` asks, reads again for what was started meanwhile, then forces what is left. Builds, the startup
  sweep, test runs, `turn` commands, the board's stops and the taps that end a builder all use it. It reads without
  blocking, as the hub and the board servers call it.
- **What a finished run left is stopped too**: a build script's, a test run's and a `turn` command's, before its turn is
  free.
- **Never for a board's server.** The hub still stops one by its group. The agents it launched are under it by parent,
  and are meant to outlive its restart.
- **When the process table can't be read**, a stop the orchestrator asked for refuses and stops nothing, as before. A
  Kill, a test run's end, a `turn` command's end and a tap can't refuse partway, so they stop the run's own group and log
  it.
- **After a crash a recorded build is stopped only when some process of it works in its folder**, as before, since its
  pid may have been reused.

## Reading the session

macOS's `ps` prints no session and node has no call for it, so one `perl` call asks for all of them by syscall number, as
`board/background.mjs` does for the priority. It took 8 ms for 706 processes, beside 61 ms for `ps`. Linux gives it in
`/proc/<pid>/stat`; `shared/process-tree.test.mjs` passes in a Linux container.

## Consequences

- A program that leaves both the session and its parent has made itself a daemon, and runs on. Xcode's `ibtoold` is one:
  a build that finishes leaves it for the next one to use, and a Kill while it still has its parent ends it.
- After a crash, a lone Xcode build service, whose folder is Xcode's own, is left running.
- Each test run's end reads the process table once more, about 70 ms on a quiet Mac.

Considered: an id in each build's environment, inherited by what it starts. macOS hides the environment of its own
programs, reading it can expose secrets, and it would stop a shared daemon another build is using. Matching by folder
alone would stop a builder, which works in the folder its task is built in.
