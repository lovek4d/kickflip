# A failed read never counts as an empty file

Status: accepted, 2026-12-22 (lovek4d/kickflip#1876). Amends [every change to a shared file is an edit](2026-12-22-1251-every-change-to-a-shared-file-is-an-edit.md). Supersedes [boot reads the Done archive once](2026-11-16-1230-boot-reads-the-done-archive-once.md).

## Context

An edit started from an empty object whenever its read failed, whatever the reason. A file that was there but couldn't be read for a moment (too many open files, a permission) was saved over with only the change in it, and no copy was kept. The Done archive was saved from an earlier `readJSON`, which falls back the same way, so one failed read cut it to the tasks being archived.

## Decision

- **Only "no such file" (ENOENT) means missing.** In an edit, any other failed read throws and the file stays as it was. A file that doesn't parse still has its bytes kept beside it.
- **`replaceJSON` reads the file first and throws if it is there and can't be read**, since its value may come from that same failed read.
- **`readJSON` still falls back on any failed read.** The page's reads go through it, and one unreadable file shouldn't take the whole board down. A change is therefore never built on it: it is an edit.
- **The Done archive is saved by an edit**, made from the cards the file holds, and everything that changes it runs under `archiveWrite`, the start-up migrations included. A failed read stops the archiving before the task leaves its item file.
- **A migration whose read fails throws**, so it runs again at the next start instead of being listed as done.
- **`remove` takes the file's lock**, so an edit in progress never puts a deleted file back.
- **A save keeps the file's permissions, and a linked file stays a link**, unless the caller names a mode. This is for Claude's `settings.local.json`, the owner's own file, and holds for every save.

The start-up passes no longer share one read of the archive. One pass was left that used it, and a copy read before the lock is what this decision rules out.

## Which read to use

Added 2026-12-23 (lovek4d/kickflip#1896). Edits were safe, but other work still read a file leniently and then wrote somewhere else from the empty answer: an ask filed twice, a second launch, a lost read mark, comments passed over. Giving each such reader a strict twin would have needed one for every reader beneath it. Instead the caller says what it is doing, and every reader beneath it follows (`shared/sure-read.mjs`).

- **To draw, read as ever.** `readJSON`, `readLog`, `namesIn` and the hub's readers give their fallback, so a page still draws with one file unreadable.
- **To write, send, launch or close from what was read, run the work in `sureRead(so, fn)`.** Any read in it that fails, however deep, throws "\<file> can't be read, so \<so>". `so` is what then isn't known or done. The work stops, says why, and its next pass tries again.
- **Under a lock nothing is needed.** `withFileLock` runs its work in `sureRead`, since what is read under a lock is read to be changed.
- **What a board's tasks hold comes from `heldTasks`** (`board/held-tasks.mjs`): every item file and the Done archive, whole or refused. A new task's number and the tickets that tasks name both read it.
- **A check of the board server is a `boardPass`** (`board/board-pass.mjs`), and reads the built board from `wholeBoard`. The pages' shared build keeps note of a file it couldn't read, and `wholeBoard` refuses that build.
- **A hub pass reads its own record with `readState`** and goes through the boards with `eachBoard`, so one board's unreadable file is reported and the other boards go on.
- **A reader with a fallback calls `failedRead` before it gives it.** One that doesn't is lenient everywhere, whatever its caller asked for.

"No such file" stays an answer, and a file that was read but doesn't parse is still started over with its bytes kept.

What a write sets going (the server's checks after a change) runs outside the `sureRead` of the work that wrote.

The cost is that work stops more widely than it must: an unreadable file on any board holds the whole GitHub check, since a board read without its tasks looks like one whose PRs are gone, and holds each close of a ticket that board might share.

## Left open

`replaceJSON` can't tell that its value came from a read that failed and then worked a moment later. The hidden asks, read marks and archived tags were still saved that way; they are edits since [an edit that changes nothing saves nothing](2026-12-22-1416-an-edit-that-changes-nothing-saves-nothing.md).
