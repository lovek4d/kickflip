# A new brief can resume an earlier agent of its kind

lovek4d/kickflip#2181, 2026-12-30. Amends [every agent resumes where it stopped](2026-12-26-0019-every-agent-resumes-where-it-stopped.md), by which a brief written after a run was always a new agent's. The owner: "if it's the same prototype" resume the agent that made it, and "we could have readers resume as well under the same rules if they are relevant to a new read. Just an agent level functionality, for any agent request the board informs the orchestrator previous runs of that agent type are available to resume if relevant to the topic (if they fit the requirements, so the 150k etc becomes mechanical too)".

From 12/23 to 12/26, 22 later rounds of a prototype or visual cost $1.53 each on average, against $1.57 for a first one: each new agent read everything again.

## Decision

- **The board says which runs can resume.** `resumable-runs.mjs resumableRuns` answers it for every kind the orchestrator briefs: the task's own runs of that kind that have ended, are not paused, and that `headless.mjs carryOn` would resume. So the size of a session is never the orchestrator's to judge. A session is offered once, by its newest run.
- **A run is there while its log is.** The log names the folder Claude finds the session by and says its size, and is kept 7 days ([run logs and land taps keep 7 days](2026-12-01-2200-run-logs-and-land-taps-keep-7-days-and-a-live-run-keeps-its-log.md)). After that a run is not offered.
- **The orchestrator picks by topic.** `item brief` takes `--resume <run>`, by the run's start, when the new work follows from what that run did, or `--fresh`. A second opinion, or a check of that agent's own work, is always fresh. The choice is stored on the brief, and never read from its words.
- **It is told where it matters, not in the skill.** The owed brief's wait lists each run, when it ended and what it handed back, and `item brief` refuses a brief that chooses neither. With no run to offer, nothing is asked.
- **A round of its own.** The resumed run has its own record, row, notes log and figures, on the session it carries on. It keeps that run's model and thinking level whatever Hub settings say now, so a brief that names another model takes `--fresh`.
- **What it is sent** (`round-brief.mjs`): the brief, that files may have changed since it last read them, to change a page it made and post the next version, and its new record's commands. The brief its session started from stands, and no agent's first brief changed.
- **A skill's run goes on as that skill's.** The owner's `/name` run is a reader, so a reader brief can pick it; it keeps the skill's tools and rules. The owner's own `/name` always starts fresh, as no brief chooses for it.
- **Not resumable by the launch, a fresh agent.** The session may have passed the cap, be gone, or fail to start. The fresh agent starts from the same brief on the same model, and the thread says so.

Not covered: a parent's or a related task's runs, which may know the topic too. That waits until this has been used.
