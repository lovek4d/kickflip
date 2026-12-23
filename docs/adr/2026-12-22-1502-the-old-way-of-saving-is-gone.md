# The old way of saving is gone

Status: accepted, 2026-12-22 (lovek4d/kickflip#1881). Amended by [the save check counts every JSON writer](2026-12-23-1534-the-save-check-counts-every-json-writer.md). Completes [every change to a shared file is an edit](2026-12-22-1251-every-change-to-a-shared-file-is-an-edit.md). Supersedes [concurrent board writes merge instead of overwrite](2026-11-04-2030-concurrent-board-writes-merge-instead-of-overwrite.md), [store merges match records by key when they have no id](2026-11-15-1500-store-merges-match-records-by-key-when-they-have-no-id.md) and [lists of words merge by their entries](2026-12-22-1102-lists-of-words-merge-by-their-entries.md).

## Context

Every save of a task, a question or a run's record had become an edit. `writeJSON` and the merge behind it (`board/merge3.mjs`) were left with one caller, the board's settings. A few places saved a board's files by hand: two rewrote `board.json` with no lock while the board might be running, and two took the file's lock themselves.

## Decision

- **`writeJSON`, the hidden mark of a read and `merge3` are deleted.** `readJSON` returns what the file holds.
- **`board.json` is changed by edits.** A setting, a rule, a reviewer pick and a schedule decide on the file as it is under its lock. So do a join of a board that exists and the hub's move of `auto_triage`. One process still makes its own settings changes in the order they were asked for, since the lock alone keeps no order.
- **`editJSON` takes `strict`.** A file that doesn't parse is refused and stays as it is, where an edit otherwise keeps its bytes aside and starts from `{}`. The migration ledger, the prototype records' migration, a join, the `auto_triage` move and a rename use it: each makes no sense without what the file held.
- **A board's migration runs inside its ledger's edit,** however long it takes. A second server of the board has to wait for it, and nothing else edits the ledger. A ledger that doesn't parse runs no migration, where it used to run every one again.
- **A plain refusal replaces the falling count.** `shared/board-saves.test.mjs` reads the source and refuses a file in `board/` that writes JSON itself, or one elsewhere that also names a board's folder. It lists the files with a writer of their own and what each writes: the host's land queue and build turns, the hub's state files, and the files in a board's folder that a single process writes.

## What keeps each merged case safe now

| the merge's rule | now |
|---|---|
| two writers change different fields | each edit reads the file under its lock, so the second starts from the first's |
| both change one field, and the later write wins | the later edit sees the first's value and decides on it |
| one side changes a value, the other leaves it | an edit touches only what it changes |
| two add to a list, of words or of records by `id`, `key` or `number` | each adds to the list as it is under the lock |
| one adds a list's first entry, or takes off its last, beside another's change | the same: a missing list is read as empty inside the edit |
| one side takes an entry off, the other changes it | the second finds it changed, or gone, and decides |
| one side reorders a list of words | a task's `--related` and a reviewer pick set the list whole; a task's blockers are saved as what the command adds and takes off (`changeDeps`) |
| a list whose entries repeat or have no name is one value, and the later write wins | that loss is gone: the list is changed under the lock |
| two first writes of a file | the second waits, and reads the first's |
| a second write of one value saves only what changed since its first | there is no value to write again |

Two gaps the merge had also close. Two PRs of one number in two repos, added at the same moment, both stay. Two tags that differ only in case, added at the same moment, leave one.

## Considered

- **Refusing by an import of `saveJSON` or `fs`.** Most of `board/` reads files through `fs`, and the hub's own state is saved with `saveJSON`, so it would refuse too much. A text check can miss a save written in a new shape; the check has a test of the shapes it knows.
- **Moving the hub's own files in a board's folder** (`try.json`, `checked.json`, `incoming.json`, `upstream-merges.json`) and the watcher's. Only one process writes each, and some of those writes can't wait.
