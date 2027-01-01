# A task's notes fold by section and date each heading

## Context

A task's notes grow a section at a time and are read in one sheet, so a long task's newest section sat under everything before it. Dates were typed into headings by whoever wrote the section, some of them the wrong day.

## Decision

The board dates what it appends. Each section `item notes` or the board itself appends carries a marker on its heading's line, `<!-- at YYYY-MM-DD HH:MM -->`, in the owner's local time, and a paragraph added to Orchestrator triage has the marker on a line of its own above it. The sheet draws a date from the marker alone, never from a heading's words: small and grey at the right of the heading's line, today's as the time. Agents who read the file get the marker.

A date typed at the end of a heading, in brackets, with or without a name before it, is dropped as the section is appended, so no heading shows two. Nothing else is read from a heading, and headings written before keep what was typed.

In the sheet a task's notes fold by section: Original task, Orchestrator triage and each `###` under Working notes, which stays a plain label; notes from before the lead sections fold at each `##`. A deeper heading never folds. A task's newest section starts open, the last in the file, or every section when there are three or fewer; a section that arrives later opens and closes none. What is open is kept for as long as the page lasts, by task and by the heading's words without the marker. With more than three, Working notes' line holds Expand all or Collapse all.

A fold is a `<details>`, so a browser that searches closed ones opens it on a match. Run notes, reports and thread messages don't fold.
