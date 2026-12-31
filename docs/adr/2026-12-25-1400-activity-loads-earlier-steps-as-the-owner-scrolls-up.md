# Activity loads its earlier steps as the owner scrolls up

Amended by [what an open task shows is synced](2026-12-31-1700-what-an-open-task-shows-is-synced.md): an active task's run has no poll; its latest 200 steps are in the page's copy, which takes on what its log gains.

A run's Activity showed its latest 200 steps, a command cut at 300 characters and a text at 2,000, and nothing on the page said so. That breaks [a list on the board shows every entry](2026-12-15-1720-a-list-on-the-board-shows-every-entry.md).

## Decision

- Every step is read whole. The cut fields had one reader, `GET /api/run`'s activity (`run-read.mjs`, over `run-log.mjs` `lastSteps`), so no short form is kept.
- The poll stays the latest 200 steps and says with `more` whether there may be earlier ones. `before=<step id>` reads the 200 before a step, with nothing else.
- The reader sheet asks for them within a screen of the top, with no button and no count, and draws them above without moving the lines being read. A list too short to scroll, such as one subagent's lane, asks until it fills the view or has the first step.
- The sheet keeps what it has loaded and joins each poll to it. When more came than one poll holds, it reads the steps between.

A step's id is its log's place among the run's logs, its line's first byte and its place in the line. A log only grows, so the id holds, and reading before it costs only what is read.

## Considered

- The whole log in the poll: its size would grow with the run, every 3 seconds.
- A poll that answers only the steps after the last one held: the page would need no join, but the first poll after a phone slept would be unbounded.
