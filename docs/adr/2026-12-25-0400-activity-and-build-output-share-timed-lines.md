# Activity and build output share timed lines

Status: accepted, 2026-12-25 (lovek4d/kickflip#2061)

## Context

A run's Activity showed no times, though each step was stored with one. Asked where the time should go on a row, the owner picked a narrow column at the left and asked for one component for activity and build output, "with a mode selection of clockTime or wallTime".

## Decision

- **One component draws lines that arrive at moments in time**, `BoardUI.timedLines(lines, {mode, start})` (`board/public/ui-timed-lines.js`): a time column at the left, each row's text wrapping beside it. A line without a time leaves its slot empty, and a list with none has no column.
- **The screen sets the mode**, with no switch: `clockTime`, the time of day, for an agent's activity; `wallTime`, the time since the start, for a build's output and Main's failure log.
- **The column is the same for every row of a list.** Clock time keeps room for "12:00 pm", so it never moves. The time since the start is 5 characters, and 7 once a build passes an hour.
- **A time is drawn from an attribute**, so a copy of several lines has the lines alone.
- **A build's output is read as a terminal would show it.** A line rewritten with `\r` is its latest writing, at the time of its first byte. Colour codes, the 16, the 256 and truecolour, are drawn in the line's text, a colour holding across lines until a later code changes it. The 16 are the board's own colours; the others are mixed with the text's colour so they read on either theme. Backgrounds and every other escape code are dropped.
- **A run past midnight has clock times alone**, with no date line.

## Consequences

- Rewrites still count against the log's tail that the sheet reads.
- A colour set before the part of the log that is read is lost.
- A Codex run's log holds no times, so its activity has no column.
