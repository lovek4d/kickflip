# Every change to a shared file is an edit

Status: accepted (#1875). Amended by [a failed read never counts as an empty file](2026-12-22-1406-a-failed-read-never-counts-as-an-empty-file.md), [an edit that changes nothing saves nothing](2026-12-22-1416-an-edit-that-changes-nothing-saves-nothing.md), [a launch pass saves each launch as it makes it](2026-12-22-1438-a-launch-pass-saves-each-launch-as-it-makes-it.md) and [adding and updating a task saves once](2026-12-22-1440-adding-and-updating-a-task-saves-once.md). Amends [every process writes a board's data through one files module](2026-11-17-0521-every-process-writes-site-data-through-one-files-module.md) and corrects [working and delivered marks write under the store lock](2026-12-09-1600-working-and-delivered-marks-write-under-the-store-lock.md).

## Context

The CLI, each board's server and the hub write the same JSON files. A change was a `readJSON`, some work, then a `writeJSON`, and `writeJSON` did two things behind one call: a value still carrying the hidden mark of its read was merged with what others had written since, and any other value replaced the file whole, silently. Changes were lost four ways:

- A caller that built a new object, such as `{ links }`, lost the mark without knowing.
- The fallback read for a missing file carried no mark, so of two first writes only the last stayed.
- The mark named the read and stayed there after a write, so a second write of the same value put its first write's changes back over newer ones.
- A merge can't see a decision: where both changed one field, the later write won, however old the facts it was decided on.

Each was fixed one file at a time (#240, #1446, #1547, #1843, #1856). The common cause is that the lock covered the save, not the change.

## Decision

`board/files.mjs` owns saving a shared file, and a caller hands it the change:

- **`editJSON(file, edit)`** locks the file, reads it, runs `edit` on the value, saves it and tells the boards. Over it, `board/edit-item.mjs` has `editItem` (a task), `editRecord` (a run's record) and `editOwner` (the board's questions).
- **`replaceJSON(file, value)`** replaces a file whole, and its name says so: for a new file, one only one process writes, or a value complete in itself. It takes the lock too, or an edit in progress would save over the replacement.

A caller holds no lock, read mark or merge rule. The rules it keeps:

- An edit is short. A wait on git, GitHub, a test or a launch comes before it, and the edit then checks the facts that work relied on. A throw saves nothing.
- An edit changes the object it is given. What it returns is its answer to the caller, not the new value, so an edit that returns a changed copy saves nothing new.
- An edit may edit another file, never its own. Saving a file inside its own edit throws at once, where it used to wait on itself until the lock timed out. What a board server starts on hearing of a save is not inside that edit.
- A file that doesn't parse has its bytes kept beside it, as `readJSON` does, and the change starts from an empty object. Claude's own `settings.local.json` is the owner's file, so `board/permissions.mjs` refuses a broken one instead.

**`writeJSON` is going.** It stays for the callers not moved yet, with three of the four losses closed: it throws on a value with no mark, `readJSON` marks an object fallback, and a write moves the value's mark on to what it saved. The fourth, a decision made on an old read, ends only as each caller becomes an edit. `shared/write-ceilings.json` holds each file's count of `writeJSON` calls to a ceiling that only drops. With the last call go `writeJSON`, its `check`, the mark and merge3.

On edits now: data/ask-links.json, data/acted-on.json, data/handshake.json (the hub's ping included), the board's questions and the runs' records ([a question closes only on the answers it has as it is saved](2026-12-22-1416-a-question-closes-only-on-the-answers-it-has-as-it-is-saved.md)), the prototype records, and the session permissions.

## Corrected

The 2026-12-09 ADR left `markActedOn` as it was, as a store with one writer. It has many: each acting command marks its cards as it ends, in its own process, and two ending together lost one's mark. It is an edit now.

## Considered

- **Only refusing the unmarked write**, with the interface left as it was. It closes the first three losses and leaves every caller to know about the mark.
- **One process that writes, or SQLite.** A caller that reads, waits and then writes still saves old facts unless it is rewritten as an edit, and the CLI would need a running server or a new store.
- **Moving every caller at once.** About 35 of some 130 wait on something between the read and the save and need their steps reordered, so they move in batches.
