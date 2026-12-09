# A run's reader shows its notes and its activity

#1536. The owner, on what kickflip could learn from herdr's live agent terminals, asked whether a read-only look at a running builder could "just use the same flow as builder notes", and picked "Same reader, two views" over replacing builder notes. On the research into whether every agent shares one notes flow, they asked to simplify it into one module shared with Activity.

## Decision

- **Notes | Activity.** A run's reader sheet (its row's `notes` link) switches between two views. Notes is the notes log its agent keeps, then the run's own lines, as before. Activity is the latest 50 steps of the run's stream-json log, oldest first and newest at the bottom: each text message the agent wrote, and each tool call as its name and its main argument (its command, file, pattern, address or words). Thinking, tool results and subagents' steps (`parent_tool_use_id`) are left out. The sheet opens on Notes, or on Activity while the notes are empty. Both follow live on the same 3 s read while the run works.
- **One reader, by run.** `board/run-read.mjs readRun(site, key, run)` finds the record by its start among the card's open and past records and returns `{notes, activity, activityGone}`. `GET /api/run?key=&run=` serves it and replaces `GET /api/run-notes?file=`. The page names a run by card and start, never by a file, so the thread's started line no longer carries the notes file's name.
- **Read from the end.** The log is read backward in 256 KiB chunks until it holds the steps, so a 14 MiB log costs what its end does.
- **A run's own log only.** A past record kept before each run kept its own log names the next run's log, launched after it was done; that log is not shown for it. A run its session started itself keeps no log and says so. Run logs expire after 7 days (`shared/retention.mjs`) while notes are kept, so Activity says the log has expired rather than failing.
- **Landers.** A lander's lines fold into the build it lands, so the build's row shows the lander's activity after its own. The lander and the rebase run keep no notes: Activity is their record.
- Not a terminal, and no taking over: builders stay on stream-json, which resume and the usage readings depend on.

Amends [a run is one line and its notes open in the reader sheet](2026-12-07-1557-a-run-is-one-line-and-its-notes-open-in-the-reader-sheet.md): an agent's own steps are reachable from the page again, as a capped read-only view rather than the transcript viewer it removed.

## Consequences

- Every run's row opens something, even one whose agent never sent notes.
- Reading Claude's stream-json now lives in `run-read.mjs` beside `headless.mjs`'s and `hub/usage.mjs`'s readers; one run-log module for all of them is later work. A Codex run's plain-text log shows no steps.
