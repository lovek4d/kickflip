# A skill that makes a page hands it back as a visual

Amends [a skill runs as a reader, and a report that fits a message shows in the thread](2026-12-25-0830-a-skill-runs-as-a-reader-and-a-report-that-fits-a-message-shows-in-the-thread.md) (every reader and skill posting one report).

The board told every skill's run to write one markdown report and said nothing of a page, so a skill whose answer is an HTML page, such as an architecture review with its before and after diagrams, wrote the report and skipped the page.

The owner (12/31): "If a skill has an html output it should come as a visual, not a report."

## Decision

- **A skill that makes an HTML page hands that page back**, placed with `visual add`, in place of a report. It is the skill's own page, with its layout and diagrams, made to pass what `visual add` checks. Where the skill says to open it or give its path, it is placed instead.
- **A skill with no page keeps the report.** The run tells which from the skill's own words; the board reads no skill's text.
- **A reader briefed with skills does the same.**
- **The page alone ends the run**, as a report does, with no fault.
- **The wait names each page the run placed** that none of its later ones replaced, so the orchestrator reads it. They are found by the run each visual's thread line stores.
