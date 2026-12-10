---
status: accepted
---

# A second land of a task refuses while its first runs

Each land holds a host-wide marker, `~/.claude/kickflip/landing/<card>` with `{pid, at, merge?}`, for its whole run ([A Merge tap waits its turn to land](2026-11-04-2320-a-merge-tap-waits-its-turn-to-land.md)). A second land of the same card used to join the first: it waited, without a word, for the first to end. If the first hadn't landed the card, the joiner then landed it again.

While #1587 was being built, a builder's `builder done` ran from the CLI and was still waiting for a test turn when its session exited. The board saw a builder process gone with its record open and relaunched the builder. The new run's `builder_done` tool call joined the running land and sat silent until the tool call timed out. The builder took it for a second land and killed it.

Decided:

- **A second land refuses while the first's process lives.** `builder done`, `builder verified`, `land` and a lander's done each go through `land-marker.mjs landingAlone`. With a live marker they refuse before they touch the card: "#12 is already landing (pid N, since T); its outcome comes as its thread line, so don't land it again". A marker whose process is gone is taken over, as before.
- **A Merge tap still joins.** It is the owner's tap, made while the orchestrator's or a builder's land may be running. It waits for that land, then finishes what that land left. This keeps the merge-tap ADR's join.
- **The board relaunches no builder while its task's land runs.** A tracked headless builder whose process is gone counts as running while its card's land marker lives (`runs.mjs reviveBuilders` `landing`). It is neither relaunched nor handed back as exited twice. Once the land ends, a landed card closes the record, and a refused land leaves it open for the usual relaunch. The lander launch already skipped a card whose land runs (`landable`'s `running` step).
- **The marker has its own module.** `worktree.mjs`, which is past the size limit, gave its marker code to `land-marker.mjs`: `joiningLand` is now `landingAlone`, beside `runningLand` and `clearStoppedLand`.

Considered:

- Keeping the join, with a line saying the call is waiting. The joiner still relands after a failed first land, and a tool call still waits through someone else's land.
- A stored land state per card (`landing {run}`) in place of the marker file. That is a broader design, still open. This marker is the narrow fix until then.
