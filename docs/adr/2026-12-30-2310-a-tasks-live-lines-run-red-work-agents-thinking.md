# A task's live lines run red, its own work, its agents, then thinking…

Status: accepted (lovek4d/kickflip#2229)

Amends [a task's live status says what each agent is doing in one phrase](2026-12-26-0830-a-tasks-live-status-says-what-each-agent-is-doing-in-one-phrase.md) (thinking… beside a task's work, and waiting or paused agents) and [one line runs from an agent's brief to its merge](2026-12-26-0430-one-line-runs-from-an-agents-brief-to-its-merge.md) (working over thinking on a card).

## Context

A task could draw several live lines, one for its own work and one for each agent beside it. Red lines, such as a refused tap, sat under the blue and orange ones. thinking… took the first line only when the task had nothing else, so it was hidden while an agent worked. An agent that was paused, or asked for and not started, had no line at all.

The owner, on whether thinking… has a line of its own while an agent works: "Yes, under the agent's line". And on the order: "thinking/working should always be the last line. red at top, then task work, then agents, then thinking/working".

## Decision

- **Order:** red lines; the task's own work (its build, land or wait); the other agents, oldest first; the owner step's check and the ETA; and last, thinking….
- **thinking… is the orchestrator's line** and is drawn whatever else the task shows. With nothing else it is the only one. Working is said of agents, never of it. While the task's own brief is being written, that briefing is what the orchestrator does, so it reads alone.
- **Lines are not sorted by colour beyond red**, so one does not jump as its agent goes from briefing to working.
- **A waiting or paused planner has a grey line with no dot:** "reader paused: usage limit", "prototype starts when the pause ends", "grill starts at 3:50 pm", "reader waiting to start", and "/name …" for the owner's skill. The task's own comes first of the agents, and replaces "grilling…" while its launch is still to make (`run-steps.mjs` `liveAgents`).
- **No limit on lines.** A list on the board shows every entry.
- **The lane, the sidebar and the logo still follow working over thinking.**

## Considered

- **Red last, as it was.** It put what needs the owner under what needs nobody.
- **thinking… right under the agent's line**, above the other agents. The owner put it last.
- **Lines for waiting helpers.** A working helper has none, and its build's line covers it.
