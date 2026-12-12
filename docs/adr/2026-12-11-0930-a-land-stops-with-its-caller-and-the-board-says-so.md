---
status: accepted
---

# A land stops with its caller, and the board says so

[A land started from the CLI runs as a detached lander it follows](2026-12-10-1530-a-land-started-from-the-cli-runs-as-a-detached-lander-it-follows.md) promised that a caller killed mid-land leaves the land running, because the lander has a process group and session of its own. That holds for the end of the follower alone (a Bash tool's cap, a closed terminal). It doesn't hold when Claude Code stops a background task: it kills every process under the task by parent pid, and a detached child is still its parent's child. A real task stop killed such a child and left no trace on the card: no line, a landing marker with a dead pid, and a record open for a process that was gone.

Decided:

- **A land stopped with its caller stays stopped.** Reparenting the lander to init, so a task stop misses it, was built and dropped: a land the owner stopped on purpose would run on as a process nobody holds.
- **The board server finds it and says so.** Each pass (runs.mjs `closeStoppedLands`, at the head of `tick`) reads the landing marker of each card in Landing (land-marker.mjs `takeStoppedLand`). A marker whose process is gone is the land's record with no result. It is taken off, and the card gets the red `land-failed` line, "its land stopped with its caller". This extends the landing marker, which already names one land per card, rather than adding a second detector; `launchLanders` keeps the lander the board launched itself, by its landers.json pid.
- **The verified build is left ready.** A held Merge's land shows its Merge again. A build record left open with no live process is handed back (`relaunchLander`), so the card waits to land and the board lands it again, as it does for a lander that exited. A builder whose own process lives keeps its record and lands again itself. The orchestrator can land it by hand with `builder verified` or `land`.

Considered:

- Keeping the lander alive with a double fork. It outlives a task stop, but also a stop the owner meant, and the follower no longer sees its exit.
- A fault line from the follower on its own signal. A killed follower is gone and can't write it.
