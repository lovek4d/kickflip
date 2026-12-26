# A hold or skip writes a line when it starts and when it ends

Amended by [One line is an agent's whole run, from its brief to its end](2026-12-26-0230-one-line-is-an-agents-whole-run-from-its-brief-to-its-end.md): a briefed planner a pause holds says so on its own line, and writes none.

A lander waited 8.5 minutes with nothing on its task saying why: a hold or skip (the land step's held, blocked, resuming, asking and worktree-gone, a launch the usage gate holds, a Todo card left ready) showed only on the card's live status, which leaves no record.

Decision: each of those writes a `held` line on the task's thread, in the words of what holds it ("Landing held: host busy", "Launch held: usage paused"), and the launch that follows writes a `held-ended` line. Both are once per change, read from the thread's newest hold line (`appendHold`, `appendHoldEnd` in `board/cards.mjs`): a pass that finds the same hold again writes nothing, and an end writes only after a start stands open. The existing `planner-held` and `host-busy` lines count as starts. An end comes from the launch itself (`launchBuilder`, `landByBuilder`), so each way a hold lifts writes it once.

A hold left open when its task closes without a launch gets no end line.
