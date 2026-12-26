# Agents

Repo-wide conventions for agents working in this repo. CONTEXT.md holds the vocabulary, each entry what a word means in three sentences or fewer; docs/adr holds the decisions, every rule among them ([A glossary entry says what the word means, and its rules are in decisions](docs/adr/2026-12-25-1600-a-glossary-entry-says-what-the-word-means.md)).

## Colour priority

When several statuses compete for one mark (a dot, a badge, a line's colour, a row's word), the order is **red > orange > blue > green > purple > grey**.

- red: faults and what needs the owner now (broken, down, not listening, the sidebar's "N action needed").
- orange: attention and work the owner or an agent acts on now (busy, working, starting, Action needed, a builder's line, staged), and an integration that is on but not ready, whatever the reason, Slack's line on every board included.
- blue: info for the owner to read or see (updates, review, planners, a card blocked by the owner or by a task, its block and unblock lines).
- green: done and well.
- purple: merged, past done.
- grey: idle and paused, the "Work paused" banner and an orchestrator at the usage limit included, and an integration that is off or still checking.

A button that stops something is red, such as the Orchestrator panel's Exit. A chip the owner removed is red until it goes, while a tap still brings it back ([A removed chip turns red with an undo, and is sent as it goes](docs/adr/2026-12-26-0345-a-removed-chip-turns-red-with-an-undo.md)).

A lower colour never hides a higher one: a pause or a busy host drops off the Hub row while a red fault is on it. The exception is a lane's own mark, which is its lane's colour whatever its tasks are: Todo grey, In Progress orange, In Review blue, Done grey ([One Action needed count, and a lane's mark is its lane's colour](docs/adr/2026-12-21-0522-one-action-needed-count-and-a-lanes-mark-is-its-lanes-colour.md)). The meaning of each colour is CONTEXT.md's **Colour rule**.

## Working on kickflip

- A source file stays under 48 KB so an agent reads it whole. `shared/source-size.test.mjs` fails a bigger one, and holds each file already past it to its current size in `shared/source-ceilings.json`: it may only shrink, so lower its ceiling there as it does and delete the line once it is under. Two branches' ceilings merge by each file's minimum ([Size ceilings merge by their minimum](docs/adr/2026-12-10-1100-size-ceilings-merge-by-their-minimum.md)). Split along a seam when a task touches one.
- The JavaScript is type-checked from JSDoc and `.d.ts` (`npx tsc -p .`); the stored shapes are in `board/stored.d.ts`. `shared/typecheck.test.mjs` fails a type error in any file, and holds each file that had errors to its count: lower its line as you fix them, and delete it at none.
- A change to a board's JSON file is an edit: `editJSON` (`board/files.mjs`), or `editItem`, `editRecord` or `editOwner` over it. `replaceJSON` replaces a file whole. Nothing else writes one, and `shared/board-saves.test.mjs` refuses a save made by hand ([Every change to a shared file is an edit](docs/adr/2026-12-22-1251-every-change-to-a-shared-file-is-an-edit.md)).
- Code that writes, sends, launches or closes from what it read runs in `sureRead` (`shared/sure-read.mjs`), where a file that can't be read stops it; a lock's work already does. Only what draws reads outside it ([A failed read never counts as an empty file](docs/adr/2026-12-22-1406-a-failed-read-never-counts-as-an-empty-file.md)).
- The page keeps saved copies of `api/board`, threads, notes and the hub page's and settings' answers. A change that makes the page read an older copy wrong adds a file to `board/shapes/`, `YYYY-MM-DD-HHMM-<slug>.md`, saying what it would read wrong ([A saved copy is keyed on its shape's number](docs/adr/2026-12-21-0856-a-saved-copy-is-keyed-on-its-shapes-number.md), [Each change to a saved copy's shape adds an entry of its own](docs/adr/2026-12-24-1146-each-change-to-a-saved-copys-shape-adds-an-entry-of-its-own.md)).
- Every board runs the shared `board/` code: make board changes there and copy none into a site, whose `public/` holds only its own files. Changes to the hub or the board template come in as asks on kickflip's own board.
- A control with On and Off has Off at the left and On at the right ([Every on/off setting has Off at the left and On at the right](docs/adr/2026-12-22-0642-every-on-off-setting-has-off-at-the-left.md)).
- Every choice the owner makes is saved and synced as they make it, confirmed or not, in the scope of what it belongs to, such as a question, a prototype or a task's sheet, and the newest change by the device's clock wins (`board/drafts.mjs`). Folds, open sheets, scroll and column widths are the device's own, and a secret is never saved as a draft ([Every choice is kept before it's confirmed](docs/adr/2026-12-26-0712-every-choice-is-kept-before-its-confirmed.md)).
- The board never hides data behind "+N more", a count or an ellipsis: every entry shows, wrapping as needed. The only exception is a format with a hard limit the board doesn't set, such as a push notification's length, and the code names that limit where it cuts ([A list on the board shows every entry](docs/adr/2026-12-15-1720-a-list-on-the-board-shows-every-entry.md)).
- Read the ADR before changing what it covers. A new decision gets an ADR named by the minute you write it, `docs/adr/YYYY-MM-DD-HHMM-<slug>.md`, never a number; prose and comments link an ADR with its title as the link text.
- Text parsing is no part of this app's workflow logic ([Workflow logic reads stored fields, never free text](docs/adr/2026-12-15-1538-workflow-logic-reads-stored-fields-never-free-text.md)). Never read meaning out of free text, by regex or string matching on a message's body or signature, a title or a command's printed output, to decide who wrote something, what state a task is in or what happens next. Read a stored field: an event's kind or data, a record's state, a marker the board wrote itself. When the field doesn't exist yet, store it where the text is made.
- A commit made by hand, outside any task's land, follows the land's standard: a Conventional subject of at most 100 characters ending " (owner/repo#N)" for a task with a ticket, and a `Refs: owner/repo#N` trailer for that ticket and each related task's: each ticket in full, `TEAM-N` on Linear.
