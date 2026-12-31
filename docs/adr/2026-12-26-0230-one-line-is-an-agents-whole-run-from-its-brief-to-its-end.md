# One line is an agent's whole run, from its brief to its end

Amended by [agents have a model setting, and every run a thinking level](2026-12-26-0420-agents-have-a-model-setting-and-every-run-a-thinking-level.md): an ended run's line names its role, model and level.

Status: accepted (lovek4d/kickflip#2099). Amended by [One line runs from an agent's brief to its merge](2026-12-26-0430-one-line-runs-from-an-agents-brief-to-its-merge.md): a build's line goes on through verifying to merged, and a held run reads paused. Amended by [a builder's line starts at its briefing](2026-12-26-0930-a-builders-line-starts-at-its-briefing.md): a builder's line has a briefing and a briefed too, and briefing takes its agent's colour, so a planner's is blue.

Amends [A running run's row is pinned to the bottom of its thread](2026-12-23-1735-a-running-runs-row-is-pinned-to-the-bottom-of-its-thread.md), [A run is one line and its notes open in the reader sheet](2026-12-07-1557-a-run-is-one-line-and-its-notes-open-in-the-reader-sheet.md) and [A hold or skip writes a line when it starts and when it ends](2026-12-07-2300-a-hold-or-skip-writes-a-line-when-it-starts-and-when-it-ends.md).

## Context

One run took several lines: "Prototype started" when the orchestrator had written its brief, "<agent> · started" when its
record opened, its live row, a "Launch paused" line under a pause and a red line of its own when it couldn't start. While
the brief was being written, no line said so. The owner picked, from a prototype, one line that starts with the brief, and
no started line.

## Decision

- **A run's line begins with its brief**: briefing while the orchestrator writes it, briefed once it is written, working
  once the agent is up, then waiting, finished, stopped or failed as before. It is one line throughout, last in the thread
  until the run is over, and its time is its newest.
- **briefing starts when the orchestrator is on the task**, its topic, not at the tap. It pulses and has no notes link.
  A brief owed again after a stop, and a skill the owner runs themself, have no briefing line.
- **briefed doesn't pulse, and its notes link opens the brief.** While a pause holds it, it reads "briefed · starts at
  <time>", or "briefed · starts when the pause ends" with no known end. The thread line for a held planner's launch is no
  longer written: the row says it. A held build, skill run or paused run's resume keeps its line.
- **running reads working**, for every agent and subagent.
- **An agent that couldn't start turns its line red**, "couldn't start: <why>". One refused before it had a record has no
  line to turn, so it keeps a fault line.
- **One other line marks where a run began.** The owner's tap or message marks a run they asked for, their Visual request
  included. A run the orchestrator asked for has a grey "Prototype requested", "Grill requested" or "Reader requested",
  from its brief's kind. A build or rebase run has its task's move, "Moved to In Progress: slot available", and on a task
  already In Progress "Builder requested" or "Rebase requested". A resumed section still has its "resumed · <why>" line.
  `questions.mjs placeBrief` decides it for a brief, so dropping the orchestrator's line is one edit there.
- **Colours**: orange for briefing and briefed, the orchestrator's own work and a start that is due; grey for one that
  waits out a pause; then a planner's blue and a builder's orange while they work, green once finished, red for a fault.
- **The task reads thinking… while its brief is written**, in its live status and on the owner's message. Briefed is
  neither thinking nor working.
- **The server draws the line from stored fields** (`thread.mjs withBriefs`): the task's `briefs`, the run's record, the
  topic and the usage gate. Nothing is stored for it, so a pause that changes its end changes the line.

## Consequences

- A planner's line turns from orange to blue when its agent starts.
- Threads keep the started and paused lines stored before this.
- A sheet opened on the brief follows the run: its record keeps the brief's time (`briefedAt`), which the page matches.
