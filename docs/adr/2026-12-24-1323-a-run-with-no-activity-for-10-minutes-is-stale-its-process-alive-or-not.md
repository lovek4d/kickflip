# A run with no activity for 10 minutes is stale, its process alive or not

lovek4d/kickflip#1996, 2026-12-24.

Amended by [a quiet run is asked about at 30 minutes, then hourly once left](2026-12-31-0355-a-quiet-run-is-asked-about-at-30-minutes-then-hourly-once-left.md): a run is quiet after 30 minutes, not 10, and the orchestrator can leave one that still works.

Supersedes "A live process is never stale" and the 15 minutes in [stale is a footer word after 15 minutes, and quiet is gone](2026-11-13-2030-stale-is-a-footer-word-after-15-minutes.md). The footer word stays the only mark.

## Context

A planner read stale 15 minutes after its last status line, however busy its log was, so a visual agent at work was reported as gone silent. A builder whose process lived never read stale, so a hung one would never have shown.

The owner: "make sure the board reports a stale agent tool or builder if no activity reports for 10 minutes to align".

## Decision

- **Every kind of run**: a builder, a planner, a reader, a visual agent, a skill and a lander.
- **Activity is anything the run does**: the newest of its status line, its log's last write and its worktree's transcript. `silence.mjs` reads the times alone, never the log's words. The snapshot carries each open run's log time and whether its process is gone (`sessions`).
- **Stale after 10 minutes with none**, the same number as a reminder ([the owner's acts remind in a minute, the rest in ten](2026-12-24-1322-the-owners-acts-remind-in-a-minute-the-rest-in-ten.md)). A run whose process is gone is stale at once, but for a build the board is about to launch again, within a minute: it is stale once the board has given up on it, or after the 10 minutes.
- **A run isn't quiet while the board knows what it waits on**: a command of its task's in the Mac's line, its land or hand-back, waiting or running, a pause or a hold, or its own ask with no answer. The count starts when that ends. A command that took its turn in the line writes "its command ended" on the task's live line, a resume and an answer have lines of their own.
- **A live run is looked at, not restarted.** Its Next says to read its log first and leave it when it still works, and how to stop it when it is stuck. A gone builder's Next still says to restart it.
- **A run beside the task's work is judged by its own log**, so a busy builder doesn't hide a stuck visual agent, nor the reverse.

## Known limits

- A command in the line excuses every run of its task, since the line knows the task and not which of its agents asked.
- A builder's own small test run waiting for a benchmark to end holds no place in the line, so a wait of over 10 minutes there reads stale.
- No command stops a planner, so a stuck one's Next names its process to end.
- The board closes a gone planner's record within a minute, so its stale wait can open and clear in that time.
