# A file that hasn't changed isn't read again

One changed file rebuilds the whole board, since one task's state can move another's. The rebuild also read every file again: each card's notes, each reply, `owner.json` and `delivered.json` whole, and `items.json` eight times. [The event log and threads are parsed once](2026-11-16-0205-the-event-log-and-threads-are-parsed-once-and-archived-cards-agent-files-go-unread.md) already kept the logs, and [The board sends every archived task's name](2026-12-24-2328-the-board-sends-every-archived-tasks-name.md) the archive's refs, and [A task's thread is one module that knows no lane](2026-12-24-2230-a-tasks-thread-is-one-module-that-knows-no-lane.md) the builder records, each with a check of its own.

## Decision

- **One keeper holds what was made of a file.** `files.mjs` `keeper()` gives back what a caller made of a file until the file's stamp moves. `readLog`, `keptJSON`, `readKept`, the notes (`questions.mjs` `itemNotes`) and the replies (`snapshot.mjs` `withReply`) all go through it. `readLog` still parses only what was appended.
- **Every read checks the disk.** Commands write these files with the server not involved, so nothing is kept by time, and a signal that was lost can't leave an old value. The cost of an unchanged file is one `stat`.
- **The stamp is the inode, the size, and the modified and changed dates.** The changed date also moves when a file's mode does, so a file that can no longer be read still fails as it did, instead of answering from memory. It moves too when a tool puts the modified date back.
- **What is kept is frozen.** Every reader shares it, so one that changes it fails at once. `readKept` is `readJSON` for a reader that changes nothing. `withArchived` builds a new list of items, and `keepOwnerWaits` tries its step on copies, then saves through `editJSON`, which reads the file itself.
- **A failed read keeps nothing new.** It is told as every failed read is ([A failed read never counts as an empty file](2026-12-22-1406-a-failed-read-never-counts-as-an-empty-file.md)). Only the archive's refs fall back to the last good read.
- **A plain notes file's path is checked with one `lstat`.** `notes-path.mjs` `planPath` resolved the folder's and the file's real paths for each card, which cost about twice what reading the notes did. A file directly in the folder that is no link can't lead out of it. A link, or a file in a folder below, is still followed.
- **Only what a rebuild reads was moved.** `readJSON` stays for everything else, since many of its callers change what it gives them.

The server's memory holds the notes, replies and records it has read until it restarts, including those of a card that has since been archived.

## Measured

On a copy of /hub-orchestrator's data (about 360 items), nothing changed between the reads, median of 25 runs in each of two rounds, processor time. Other work ran beside it, with the load at 15 to 16 on 10 cores, so the figures are provisional.

| | before | after |
| --- | --- | --- |
| reading the board (`readSnapshot`) | 84 and 83 ms | 49 and 69 ms |
| reading the notes (`cardNotesOf`) | 64 and 63 ms | 10 and 12 ms |
| `buildBoard`, which this doesn't change | 54 and 55 ms | 53 and 84 ms |
| the whole rebuild | 205 and 201 ms | 116 and 162 ms |

The built board, its threads and its notes were identical before and after.

A rebuild that follows a change to `items.json` parses it once, where it parsed it eight times.

Considered:
- keeping `readJSON`'s own values: its callers change what they get, so each would need a copy, which costs about what the parse does;
- keeping by the change signals the server gets: a lost signal would leave an old value until a restart.
