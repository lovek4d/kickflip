# The restart card lists what a restart stops

Superseded in part by [Exit stops the orchestrator, and the next wait starts a new one](2026-12-24-2120-exit-stops-the-orchestrator-and-the-next-wait-starts-a-new-one.md): the card asks "Exit Orchestrator?", its list comes from `hub/exit-stops.mjs`, no server restarts and no message follows.

A board's Restart asks "Restart Orchestrator?" with "Builds keep running." and, under it, one entry per thing the restart stops, read as the card opens (`hub/restart-stops.mjs`).

- A restart stops the orchestrator's session, with its own Agent helpers and commands, and the board's server. Builders, planners, reviews, tests, lands, Run scripts and a builder's helpers are detached process groups, so they carry on and are never listed. The server comes straight back and is never listed.
- Listed: the orchestrator, while its session's turn is under way, on its topic's task when it has one; and each helper still running.
- A helper is running while Claude Code's record of it beside the session's transcript (`subagents/agent-<id>.meta.json`) has no `finished`. A session stopped under a helper never writes it, so one that last wrote before the session's process began, or an hour ago, counts as gone.
- A failed read says "Couldn't check what's running." and the card still opens: it never reads as nothing running.
- The message afterwards is "<board> is back.": the request returns once the server answers, before any orchestrator starts.
