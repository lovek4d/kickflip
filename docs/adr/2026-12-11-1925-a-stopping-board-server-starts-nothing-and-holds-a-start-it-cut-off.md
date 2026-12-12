# A stopping board server starts nothing and holds a start it cut off

Amends [A refused start returns the card to ready](2026-11-16-0500-a-refused-start-returns-the-card-to-ready.md) and
[New code restarts on a busy board once no land is landing](2026-11-16-1500-new-code-restarts-on-a-busy-board-once-no-land-is-landing.md).

The hub restarts a board's server for new code after each land on its own clone, stopping it with SIGTERM to the
server's whole process group. On 12/10 one such stop killed a pull's `git worktree add`, a child of the server, and the
start was written as a refusal: the task waited for an owner's `builder pick`, and then sat for hours. The stopping
server also pulled another task three seconds after its SIGTERM, while `close()` waited for its passes to settle.

## Decision

- `close()` marks the server stopping before it waits for its passes. From then the auto pass (pull and launches) and
  the minute's revive start nothing, and a build start (`runs.mjs startTappedBuild`, the pull's and the Build tap's)
  leaves the task ready through `leaveReady`, "Start held: the board server was restarting".
- A start that fails while the server is stopping is held the same way, not refused: the failure is the stop's, and
  the next server's pull takes the task with no `builder pick`. A real fault refuses on that next start.
- The worktree's git runs in its own process group (`git.mjs gitApart`, `spawnSync` with `detached`), so the hub's
  group signal no longer reaches it. Other git calls stay in their caller's group, so stopping a land still stops its
  git.

## Consequences

- A held start writes a held line on the task, as a pause or a busy host does; the next server's first pass ends it.
- A pass already past its start of a planner, lander or other launch when the stop comes still finishes that launch;
  boot revive at the next server covers what it leaves half-done, as before.
