# Every agent resumes where it stopped

Amended by [agents have a model setting, and every run a thinking level](2026-12-26-0420-agents-have-a-model-setting-and-every-run-a-thinking-level.md): a resume, and a fresh agent that carries on, keep the run's model and thinking level. Amended by [a new brief can resume an earlier agent of its kind](2026-12-30-1845-a-new-brief-can-resume-an-earlier-agent-of-its-kind.md): a brief written once a run has ended may carry on its session.

lovek4d/kickflip#2096, 2026-12-26. The owner: "Why is it restarting the grill in the first place? Couldn't it resume? Maybe same rules as orchestrator/builder resume?" and "Same for all agents I mean".

A builder that stopped carried on in its own session, while a grill, prototype, reader or skill run started again from its brief. The new one read everything again and could post its questions a second time, and an Unblock tapped while the old process was still ending waited for the minute's check.

## Decision

- **One rule.** What stops a planner is a pause on its run, and the run resumes its own session once that ends, by the builders' rule ([a cold resume past 150k starts a fresh agent with a handoff](2026-11-15-0040-a-cold-resume-past-150k-starts-a-fresh-agent-with-a-handoff.md)). `headless.mjs carryOn` decides it for every agent, and `resumeSession` launches it.
- **What stops one.** The owner's block, until the Unblock (`held`); the usage limit, until its reset (`usage`); a process that vanished with no result, at once (`gone`). One that vanishes again after such a resume ends as a failure, so a run that always dies doesn't loop.
- **The pause is on the closed record.** `pause {cause, at, paused, until?}` stands beside `done`, so the task's slot is free while the run waits, and `briefs-due.mjs resumesDue` reads what is due from it. No queue holds a copy of the brief. A resume opens the same record again: one run, one row, its steps and time carried on. `pauses` keeps when each stop began and ended, and the log of the part before it.
- **It stays the agent it was.** It resumes with its own role, tools and denials, in the folder its log says it ran in, since Claude finds a session by its folder.
- **What it is told.** What stopped it, to read what is new in the notes and thread first, and that what it posted stands and is never posted again.
- **Past the cap, a fresh agent.** It starts from the same brief, as a run of its own, with a handoff: why it carries on and the old session's last message. A planner has no commits, so the handoff has none.
- **The old process keeps its launch claim while it lives.** An Unblock tapped early answers at once and launches nothing. The server signals a change when the stop it began has ended, and that pass resumes the run.
- **What doesn't resume.** A run the orchestrator stopped, a paused one too ([every agent is a row in one table, and one command stops any of them](2026-12-25-0045-every-agent-is-a-row-in-one-table-and-one-command-stops-any-of-them.md)), one on a task that is Done, one a Start ended, and Todo's own planner once its task has left planning. A brief written after the stop is a new round, with an agent of its own.
- **A resume that can't launch is given up** with the red line a planner's failed launch has, for the orchestrator to brief again.

Boards with planners stopped before this get their pause, or their queued brief back on the task, from the `stopped-planners` migration.

Not covered: helpers, whose builder waits on them and asks again.
