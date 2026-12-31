# A card pause stops its builder at its next stopping point

Superseded in part by [only the hub pauses by hand](2026-12-24-0307-only-the-hub-pauses-by-hand.md): Pause board is gone, so no new pause reads "board paused".

Amended by [a paused task's footer says it](2026-12-31-1547-a-paused-tasks-footer-says-it-and-it-draws-no-live-status.md): a paused build's footer says how long, Pause hub's reads "hub paused" alone, and it draws no status line.

Card #432. A blocked card went back to Todo with its builder killed, a held card's builder was killed at once, a bump-out sent the newest build back to Todo, and the pause line let running work run on until the builder hit the hard usage limit. Each threw away the builder's context, and a card that had started read as unstarted. The owner's answers on the card (11/09) replace all four with one mechanism.

**One card pause.** A blocked, held, usage-paused (the pause line, Pause board and Pause hub; a builder at the hard limit takes the same paused state) or bumped-out card's open main build gets a `pause {cause, words, at, by?, until?}` on its builder record, and the card stays In Progress with its worktree, branch and record. A busy host is not a cause: running work still finishes there. A landing card is never paused. `store.mjs` `requestPause` writes it; `domain.mjs` `pauseWork` decides each tick which pauses to ask (the usage pause), drop, force or resume.

**Stopping point.** The builder's next progress report, call or ask is its stopping point: the reply tells it to commit what it has and end its turn, and the board marks the build paused, writing "Paused at <phase>: blocked by #53. It resumes once nothing blocks it." A builder in `builder asks --wait` is already at one and gets the same reply. Past 15 minutes (`PAUSE_HARD_STOP`) the board marks it paused and stops its headless process. A cause that clears before the builder stops drops the pause with no line. A paused build frees its implementer slot.

**Resume.** Once nothing pauses it the board writes "Resumed: nothing blocks it." (or "unheld", "the usage pause lifted", "a slot freed") and resumes the builder's own Claude session, `claude --resume <session>`, in its worktree, telling it the pause cleared and its record is still open (`headless.mjs` `resumeBuilder`; a Codex or session-less build launches fresh). Paused cards resume before the pull starts new ones, oldest pause first, as slots allow. A builder running in a session the board didn't launch gets the same pause reply, and the clear sends `builder-resume` for the orchestrator to tell it to carry on.

**Words.** The card's footer reads "pausing · <cause>" in orange (work under way, the colour rule's orange), then "paused · <cause>" in grey, in place of held or blocked by; its phase bars stay at the phase it stopped at, dimmed (take A). The usage cause reads "usage limit", or "board paused" / "hub paused" for the owner's manual pauses. The Todo "bumped out by #N" footer and its sort are gone.

Supersedes:
- [A block past Todo bumps a build and holds a land](2026-11-06-0102-a-block-past-todo-bumps-a-build-and-holds-a-land.md), in part: a card blocked In Progress pauses there instead of going back to Todo, and a session's builder is paused rather than refused. Blocked In Review is unchanged.
- [A bump marks the priority through every lane](2026-11-06-1700-a-bump-marks-the-priority-through-every-lane.md), in part: the bump-out pauses the build In Progress, close to the paused-build state gh327-pause prototyped, instead of sending it back to Todo.
- [Done and Hold stop the card's headless builder](2026-11-05-0900-done-and-hold-stop-the-cards-headless-builder.md), in part: Hold pauses a running build at its next stopping point, and Unhold resumes its session rather than launching a fresh builder. Done still stops at once, and Hold still stops a planner at once.
- "Running steps finish" in [work pauses at the pause line](2026-11-01-1710-work-pauses-at-the-pause-line.md) and "Running work finishes" in [the pause line reads every headless agent's usage](2026-11-06-1249-the-pause-line-reads-every-headless-agents-usage.md): a running Claude build pauses at the line (a Codex build at Codex's).

Considered: moving every paused card back to Todo as before (loses the session's context and reads unstarted); stopping at once on every cause (the owner wanted committed work and a clean stopping point).
