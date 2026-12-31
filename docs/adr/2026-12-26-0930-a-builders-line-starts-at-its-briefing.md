# A builder's line starts at its briefing

Status: accepted (lovek4d/kickflip#2118)

Amended by [a task's agents say who it is with, and no phase does](2026-12-30-1922-a-tasks-agents-say-who-it-is-with-and-no-phase-does.md): grilling, prototyping and reading are no longer stored, so a task that reads discussing is stored so.

Amended 2026-12-31 (lovek4d/kickflip#2275): briefing takes the colour its agent has while it works, so a line keeps one
colour from its briefing on. Orange stays right for a builder's, and a planner's (grill, prototype, reader) is blue, on
its line in the thread and in the task's live status. The owner: "Briefing status line is not strictly orange, it should
match its agent. Same for the briefing live status".

Amends [every lane has phases](2026-11-11-1200-every-lane-has-phases.md) (the word shown is no longer always the stored phase), [research is a Todo phase its planner reports in](2026-12-05-0236-research-is-a-todo-phase-its-planner-reports-in.md) (reading shows as discussing), [the owner reads "staged"; the stored phase stays "staging"](2026-11-15-0700-the-owner-reads-staged-the-stored-phase-stays-staging.md) (staged turns to briefing), [rules for lanes, phases and colours](2026-12-25-1605-rules-for-lanes-phases-and-colours.md) (the word for a task in reading), [one line is an agent's whole run, from its brief to its end](2026-12-26-0230-one-line-is-an-agents-whole-run-from-its-brief-to-its-end.md) (a builder has a briefing too) and [agents have a model setting, and every run a thinking level](2026-12-26-0420-agents-have-a-model-setting-and-every-run-a-thinking-level.md) (a build is named by its role while it runs).

## Context

A Todo task read grilling or prototyping long after its agent had ended: the word said which round came last, not what was happening, which the live status says. A staged task read "thinking…" while the orchestrator prepared it, and nothing in the thread showed a builder until it ran, unlike every other agent. The owner: "just backlog > discussing > staged > briefing (maybe with pulsing dot?) > ready", then "Briefing can be orange. Still relates to preparing a builder, and aligns with staged. Builder is just an agent anyway, it's the same deal."

## Decision

- **Todo reads backlog, discussing, staged, briefing and ready**, after new and triaging. Grilling, prototyping and reading read discussing. They stay stored: each says which agent a task is for, and what owes a brief, starts a planner and offers Start reads them.
- **Briefing is a staged task the orchestrator is on**, its topic, with no other agent's brief owed there (`ui-enums.js` `briefsBuilder`, which the page and the server share). It is no stored phase. Its stage reads briefing, orange with a pulsing dot, in place of the thinking… line. Left without being readied, it reads staged again.
- **A builder's line in the thread starts there** (`builder-line.mjs`): "Builder · briefing", pulsing, then "Builder · briefed" once the task is ready, still, with a link to the task's notes. When the builder starts, its record's row takes over: "Builder · working". A task put back, or taken out of ready, has no line, since no builder ran.
- **Briefed says what keeps the builder from starting**, the first of: what blocks it, the owner's part ("waiting for you"), a refused start ("waiting for orchestrator"), a pause ("starts at 2:40 am", in grey), a busy host, or its place ("3rd in line").
- **A build reads "Builder" from briefing to merged**, with its model and level after its state while it runs too, so one line keeps one name.
- **An orchestrator that is asleep, idle or paused briefs nobody.** Any agent's briefing line goes with the topic's thinking….
- **Nothing moves differently.** The line is drawn from stored fields, and a task goes to In Progress when its builder is picked up. A build resumed or started again has no briefing.

## Considered

- **Dropping the three phases from storage.** Start's offer and the left-idle wait cover only new, backlog and discussing, and a planner's end leaves for discussing only from its own phase, so merging them would change both.
- **All briefing in blue**, as the orchestrator's own work. thinking… is the orchestrator answering, and briefing is it preparing an agent, so it has that agent's colour.
