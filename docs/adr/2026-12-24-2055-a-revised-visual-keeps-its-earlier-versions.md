# A revised visual keeps its earlier versions

Status: accepted (lovek4d/kickflip#2002)

Amends [A visual is a page an agent draws for a thread](2026-11-05-1921-a-visual-is-a-page-an-agent-draws-for-a-thread.md).

Amended by [A prototype's versions work as a visual's do](2026-12-31-0750-a-prototypes-versions-work-as-a-visuals-do.md): a shown prototype stores, numbers and draws its versions the same way.

## Context

A visual agent that spots a slip after placing its page fixes it and adds it again. Each add wrote a page and a thread
line, so the thread showed the same visual twice with nothing saying which was the newer.

## Decision

- **Stored.** `visual add` stores `replaces`, the link of the page the new one is a version of, on its thread line. A
  visual agent draws one page per run, so its next add in the same run replaces its last with no flag. A later run, a
  reader (which may draw several pages in one run) and the orchestrator name the page with `--replaces`, refused when no
  visual line on the task links it. A title never decides it.
- **Kept.** Every version keeps its page and its line. Combining and dimming happen as the thread draws, so nothing on
  disk is rewritten, and a line stored without `replaces` draws as before.
- **In the thread.** Versions with nothing drawn between them are one line, which opens the newest and reads `v3`. A
  version with something drawn after it stays in its place, dimmed, reading `v1, earlier`, and the new one is a line of
  its own. A run's row counts as something between; what the thread hides doesn't.
- **In the reader sheet.** The Round pill and its list take versions too: "Version 3 of 3" lists them, newest first. An
  earlier version has a button under it that opens the newest. Versions take each other's place in the sheet, so one ✕
  leaves them. A version that arrives while an older one is open changes the pill and shows the button, never the page.

## Considered

- **Overwriting the page.** One line and one page, but the earlier page is lost and a page changes under its reader.
- **Reaching earlier versions from the line.** A second way to do what the sheet's list does, on a line meant to be short.
