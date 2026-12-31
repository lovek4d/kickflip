# One line runs from an agent's brief to its merge

Status: accepted (lovek4d/kickflip#2100). Amended by [a task's live lines run red, its own work, its agents, then thinking…](2026-12-30-2310-a-tasks-live-lines-run-red-work-agents-thinking.md): a card draws thinking… as its own last line beside working, which the lane, the sidebar and the logo still follow.

Amends [One line is an agent's whole run, from its brief to its end](2026-12-26-0230-one-line-is-an-agents-whole-run-from-its-brief-to-its-end.md),
[A board's row says only working, thinking or idle](2026-12-22-0520-a-boards-row-says-only-working-thinking-or-idle.md),
[The orchestrator's line on a longer job reads working… until its answer](2026-12-24-0246-the-orchestrators-line-on-a-longer-job-reads-working-until-its-answer.md),
[A landing card's live line says what its land waits on](2026-11-19-0559-a-landing-cards-live-line-says-what-its-land-waits-on.md)
and the four build steps of [Builders run only their own tests; the land runs affected once](2026-11-14-0600-builders-run-only-their-own-tests-and-the-land-runs-affected-once.md).

## Context

In Progress had four steps, reading, building, checking and landing. Building is also what the Build button does, and
checking was three things: the builder reading its own diff, the board's quick check and the orchestrator's check. A
build's line in the thread read finished while its tests and its land still ran, each on a row or a live line of its
own. A failed land whose builder a usage pause held read "Builder fixing its land" in orange, with nobody fixing it. The
sidebar worked out Working from open records alone, so it dropped to idle in the gaps between them, and read Working for
an agent that was only briefed or was paused.

The owner: "Working as long as an agent is past briefed and not done, and not paused in between", and "Briefing is still
thinking, thinking means orchestrator doing things working means agents or subagents doing things. Working takes
priority".

## Decision

- **The stages of a build are Reading, Working and Verifying.** Working is everything the builder does after reading,
  its look over its own diff included. Verifying runs from the board's quick check to the merge.
- **A run's line goes on through verifying to merged**, and says its step: the quick check, the orchestrator's check,
  waiting to test with its place in line, the full tests with their counts, merging. It still splits where another
  message came between. A failed step turns it back to working once its builder resumes.
- **Where a PR opens, verifying ends as it opens**, and the line reads finished. In Review goes on as before.
- **What holds a run reads paused, in grey, with what holds it.** That includes a failed merge whose builder waits out a
  usage pause. Tests and merges use no model, so they go on through a usage pause and read verifying.
- **`run-steps.mjs runSteps` works out where each run is**, once, from the stored land state, the run's record and what
  the task waits on. The thread's line, the task's live line and the sidebar read it, so they can't disagree.
- **The sidebar reads working while any run is working or verifying.** A briefed run and a paused one count for
  neither working nor thinking.
- **Thinking is the orchestrator, working is an agent.** The current task reads thinking… whether or not its last line
  kept it (`--keep`). A helper the orchestrator starts inside its own session has no record on the board, so it reads
  thinking.
- **What the owner reads says merged, never landed**, with a PR or without one. Commands, stored states, code names and
  the words written for the orchestrator and builders keep land.
- **The stored phases stay** `reading`, `building`, `checking` and `landing`, as builders report them, and
  `run-steps.mjs stageOf` reads each as its stage. Threads written before this read the same way.

## Consequences

- The board's row can read working while no process of an agent runs: a build waiting for its turn to test is verifying.
- A merged run's line is purple, and one that finished with nothing merged stays green.
- Lines stored before this keep the words they were written with.
