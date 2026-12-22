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

## Left open

`replaceJSON` can't tell that its value came from a read that failed and then worked a moment later. The hidden asks, read marks and archived tags were still saved that way; they are edits since [an edit that changes nothing saves nothing](2026-12-22-1416-an-edit-that-changes-nothing-saves-nothing.md).
