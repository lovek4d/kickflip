# A run's subagents read from its log

#1558. The owner asked whether an agent's parallel subagents could each show as their own status log. A prototype offered four takes: child rows under the run row, a strip of state dots on the row, a list beside Activity, and one interleaved timeline. The owner picked the timeline, with the row reading "planner-T-1210 · 4 subagents · finished · notes · 08:49".

## Decision

- **The log is the source.** Claude's stream-json marks each subagent the Agent tool starts. Its start is `system task_started` with `task_type: local_agent`, keyed by `tool_use_id`, the Agent call's id. Each of its steps carries that id as `parent_tool_use_id`. `task_progress` gives its running totals. `task_notification` ends it; only a subagent's notification has a `usage` object. A background command's task (`local_bash`) is not a subagent. A `task_updated` can end one before its notification; the notification's totals still stand.
- **Lanes in the steps.** `shared/run-log.mjs` keeps a subagent's steps in a run's steps and tags each with `lane`, the Agent call's id. It adds a start step `{lane, start}` and an end step `{lane, end, tokens, tools, ms, text}` (`text` is the hand-back). The main agent's own steps have no lane.
- **Each run's subagents.** `subagentsOf(file, {over})` lists them in start order: `{lane, description, at, state, tokens, tools, ms}`. `state` is running, done, failed or stopped. A subagent with no end reads stopped once its run is over. A failed one reads retried once a later one starts under the same description. A log only grows, so each read carries on from where the last ended, kept by file while its size doesn't shrink.
- **Activity is one timeline.** `GET /api/run` gives `subagents` beside the steps, which now default to the latest 200 rather than 50 so the lanes fit. The sheet tags every step Main, or S1, S2… in start order, coloured by that subagent's state. Chips above it (All, Main, then each subagent by its description) narrow it to one lane. A run with no subagents reads as before, untagged.
- **The row counts them.** The run row reads `<agent> · N subagents · <state> · notes · <time>`. It takes the higher colour of the run and its subagents, by the colour priority in AGENTS.md. A failed subagent that wasn't retried makes the row red and its word "subagent failed". A subagent still running after its run ended keeps the row orange with the word running, over a planner's blue too.
- **Only the server tallies.** The board server's snapshot reads each run's tally (`snapshot.mjs subagentCounts`, `readSnapshot`'s `subagents: true`), and `threadOf` puts it on the run's started line. A command's snapshot would read every log whole on each call, so commands leave it out.

Amends [a run's reader shows its notes and its activity](2026-12-09-1154-a-runs-reader-shows-its-notes-and-its-activity.md), which left subagents' steps out of Activity.

## Consequences

- The row's count changes when the board rebuilds, on any of the card's writes such as a progress line, not on each line of the log.
- A Done or archived task's run rows count their subagents as any task's do ([A task's thread is one module that knows no lane](2026-12-24-2230-a-tasks-thread-is-one-module-that-knows-no-lane.md)).
- A subagent the Agent tool starts inside another subagent is a lane of its own, read the same way. None was seen on this host.
