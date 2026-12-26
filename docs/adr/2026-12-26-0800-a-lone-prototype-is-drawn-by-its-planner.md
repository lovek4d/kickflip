# A lone prototype is drawn by its planner

lovek4d/kickflip#2114. The owner asked whether prototype planners use sub-agents, and whether they should. [Picked prototypes draw in parallel, and their records merge by topic](2026-11-14-2300-picked-prototypes-draw-in-parallel-and-their-records-merge-by-topic.md) launched one sub-agent per prototype, a lone one too. In the planner logs of 12/24 and 12/25, most runs that launched sub-agents launched only one, so nothing ran in parallel, and that sub-agent started from a brief and read the notes, code and components its planner had already read.

## Decision

- **One prototype to draw:** the planner draws it itself, with no sub-agent, by the same step.
- **Two or more:** one sub-agent each, launched in one message, as before. [A prototype's sub-agents leave progress to the planner](2026-12-10-0130-a-prototypes-sub-agents-leave-progress-to-the-planner.md) holds for them.

## Consequences

- A lone run's row counts no sub-agent.
- The planner's context holds the drawing, and a lone round often passes 150k: in the logs of 12/24 to 12/26 the lone sub-agent by itself did in most runs, and none compacted. The planner runs on as before; past that size, a resume once its cache has lapsed starts a fresh agent ([A cold resume past 150k starts a fresh agent with a handoff](2026-11-15-0040-a-cold-resume-past-150k-starts-a-fresh-agent-with-a-handoff.md)).
