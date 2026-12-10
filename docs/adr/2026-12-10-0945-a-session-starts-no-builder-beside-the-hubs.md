# A session starts no builder beside the hub's

Once the hub's pull opened a ready task's builder record (`dispatched: 'hub'`) and launched its headless builder, a session's `builder start --dispatch` on that record got the reply written for the Build tap's record: "already open … launch the agent". The session launched one, so the task had two builders. And after the headless builder took the record up (no longer dispatched), a session's `builder start` passed the launch check (`launchLives`, since the hub's launch claim was held) and overwrote the live builder's record, a second builder in the same worktree.

Now, in `startBuilder` (board/runs.mjs):

- `--dispatch` on a record the pull opened leaves it as it is and answers that the hub opened it and is starting its headless builder, so the session launches no agent. The tap's record keeps its old reply. The result's `alreadyOpen` is the record's `dispatched` word, `tap` or `hub`, which picks the line.
- A session's `builder start` or `--dispatch` on the main record refuses while a live headless builder holds it, naming the builder (label, kind, model) and its pid. A record held means: it is open and taken up (not dispatched), the process of the session the board launched on it (`session.pid`) lives, and no launch wrote that session since the record started (so a relaunch the board made, which records a newer session, still takes it up).

The board's own starts (`dispatch` `hub` or `tap`: the pull, a restart in place, a rebase or fix run, the Build tap) are left as they were.

Chosen over the launch claim (`launchLives`) as the sign of a live builder: the claim is also held while a new launch's session is not recorded yet, when the start is that launch's own check-in, and it names no process to point the session at.

Chosen over making the hub's builder skip its own start when a session already launched one: the hub's launch is the board's record of what runs, and the session's launch is the one with no claim behind it.
