# A prototype's sub-agents leave progress to the planner

#1573. A prototype planner draws each round in a sub-agent, briefed with the rest of step 4. The sub-agents copied step 3 and ran `builder progress` with no `--agent`, so their lines landed in the planner's run row as the planner's own.

## Decision

Step 4 of the prototype brief (`board/headless.mjs` `plannerBrief`) tells each sub-agent it never runs `builder progress`: the planner alone reports progress, and the board shows each sub-agent from the run's log, as [a run's subagents read from its log](2026-12-09-2046-a-runs-subagents-read-from-its-log.md) set out.

## Consequences

- A planner's row carries only the planner's own progress lines; a sub-agent's state shows in the row's count and its Activity lane.
