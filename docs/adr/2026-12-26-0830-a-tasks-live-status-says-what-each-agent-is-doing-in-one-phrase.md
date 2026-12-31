# A task's live status says what each agent is doing in one phrase

Status: accepted (lovek4d/kickflip#2115). Amended by [a task's live lines run red, its own work, its agents, then thinking…](2026-12-30-2310-a-tasks-live-lines-run-red-work-agents-thinking.md): the lines have an order, thinking… has its own, and a waiting or paused agent has one too.

Amended by [a builder's line starts at its briefing](2026-12-26-0930-a-builders-line-starts-at-its-briefing.md): a brief being written takes its agent's colour, so a planner's is blue (lovek4d/kickflip#2275).

Amends [every planner launches from the orchestrator's brief](2026-11-12-0600-every-planner-launches-from-the-orchestrators-brief.md) (its status words and their blue), [a /name runs a Claude Code skill beside the work](2026-12-22-0015-a-slash-name-runs-a-claude-code-skill-beside-the-work.md) (a skill's rows) and [rules for requests, turns and merging](2026-12-25-1606-rules-for-requests-turns-and-merging.md) (a reader's row).

## Context

The owner: "Reader dot reading live status feels off, isn't it aligned with the other agent tools?" A reader beside a task's work read "Reader · reading", a skill "Skill running · /name", a brief being written "preheating" or "planning read", and an agent that was the task's own work one bare word.

## Decision

- **One phrase says what is going on, with no agent's name before a dot.** While a brief is written: "briefing reader…", "briefing prototype…", "briefing grill…". While the agent runs: "reading…", "prototyping…", "grilling…", and "running /name…" for the owner's skill, which nobody briefs. A skill is passed straight to Claude Code, unlike a reader working from the orchestrator's brief, so it reads running and not reading.
- **The words are the same whether the agent is the task's own work or runs beside it.** The task's own reads as its status line, and each other one as a row under it (`run-steps.mjs` `liveAgents`), from the same run states as the thread's rows. A brief owed or a grill or prototype running beside a build has a row too, where it was hidden.
- **Once an agent has said what it is doing, that follows its word**, with no ellipsis: "Reading · Setting up a simulated iPhone", "Running /name · Reading the notes". A skill's status lines are written headed "Running /name", so nothing reads the words back.
- **Briefing is orange, dot and words**, as work the orchestrator does to prepare an agent. A working agent stays blue, and **thinking… is blue everywhere**, in every lane.
- **A task reads briefing from when the brief is owed**, picked up or not, over the thinking… of an orchestrator on it. A brief a stop gave back reads nothing, as it has no thread line either.
- **In the thread a row names the agent, then its state**, a skill's by its /name: "/grill-me · working", not "Skill working · /grill-me".
- **The words come from the kind's row** (`agent-kinds.mjs` `briefingWords`, `runWord`, `liveWords`).

## Considered

- **"Reader · working" for every agent**, the thread's words on the task. The owner preferred the older styles and "briefing reader/reading".
- **A skill reading "reading" with its name after the dot**, as any reader. The owner asked why it differed, then leaned to "running /name", which is what runs.
