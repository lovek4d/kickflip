# A paused task's footer says it, and it draws no live status

Status: accepted (lovek4d/kickflip#2283, owner 12/31: "I think I like the footer for paused actually, maybe just drop
the live status if paused?")

## Context

With usage paused, tasks in one lane read two ways. A build waiting to be resumed after a failed land read "Builder
paused: usage limit" in its status line, with orange phase bars. A build stopped mid-way read "Working · <step>" in its
status line, with "paused · usage limit" in its footer, though nothing ran.

## Decision

A paused build is one stopped mid-way, or one the board is to resume and a hold or a block keeps back. Every cause reads
the same way on its task:

- **The footer says it**, in grey: "paused · <why> (<how long>)", the time counting from the pause. Pause hub reads
  "hub paused (<how long>)", which says paused itself.
- **An ended block is no cause.** A build stopped mid-way by a block that has ended says what holds a launch of its kind,
  and with nothing holding it but Maximum tasks in progress, "paused · waiting for a slot (<how long>)".
- **No live status.** The build's line, the busy host's line, a merge's grey line, "Next:" and the ETA are not drawn.
  A red fault keeps its line, and so does a planner's own work. An open question stays on its row.
- **Grey phase bars**, with none pulsing.
- **The run's row in the thread** says the same words. The step the build had reached stays in its notes.

A build still running to its stopping point is working: it keeps its line, and its footer says "pausing · <why>" in
orange.

`board/paused-build.mjs` holds the one function that says whether a task's build is paused and why, which the footer and
the run's row read. The page draws no line for the build while the footer says paused.

Planners' own lines, merge holds on a finished build and thread lines keep their words, as does the queued planner's
"paused" on the alert row, which is about that planner and not the task's build.

Amends:

- [A busy host hold draws as the card's live status line](2026-12-04-1930-a-busy-host-hold-draws-as-the-cards-live-status-line.md):
  a paused build the busy host holds says "paused · host busy" in its footer, without the load or memory detail. A build
  that never launched keeps the line.
- [A card pause stops its builder at its next stopping point](2026-11-09-1300-a-card-pause-stops-its-builder-at-its-next-stopping-point.md):
  its footer words gain how long, and Pause hub's reads "hub paused" alone.
