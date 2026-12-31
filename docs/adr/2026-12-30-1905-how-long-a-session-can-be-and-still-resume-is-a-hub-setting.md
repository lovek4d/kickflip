# How long a session can be and still resume is a hub setting

lovek4d/kickflip#2182, 2026-12-30. Amends [a cold resume past 150k starts a fresh agent with a handoff](2026-11-15-0040-a-cold-resume-past-150k-starts-a-fresh-agent-with-a-handoff.md). The owner, on [a new brief can resume an earlier agent of its kind](2026-12-30-1845-a-new-brief-can-resume-an-earlier-agent-of-its-kind.md): "Also a task to build a setting in the hub page for token limit on agents to resume, so 150k is adjustable."

Of this board's 16 planner and reader runs whose logs remained on 2026-12-30, 15 ended past 150,000 tokens (168,000 to 347,000), so at 150k few earlier runs were offered.

## Decision

- **A number in the hub page's Capacity section**, "Resume agents up to", in thousands of tokens: 50k to 500k, 25k a tap, 150k unless changed. settings.json keeps it as `resumeUpTo`; a missing value, or one the stepper can't make, reads as 150k.
- **One for every agent and both models.** It covers builders, landers and planners, and which earlier runs a new brief is offered. It does not cover an orchestrator, which is one long session.
- **Read at each decision** (`headless.mjs carryOn`), so a change counts from the next resume with no restart. The handoff's words and the thread's line name the figure that decision used.
- **The top is under the models' context window.** Opus and Sonnet runs on this host report 1,000,000 tokens.
- **The default stays 150k**, as the owner said. Whether to raise it waits on what resuming earlier agents costs: a long session costs more to pick up once its cache is gone.

The hour within which a session resumes whatever its size is unchanged.

Amended by [every number on the hub page can be typed](2026-12-31-1127-every-number-on-the-hub-page-can-be-typed-and-the-pause-line-goes-down-to-1.md): any whole number from 50 to 500 can be typed, and reads as it is.
