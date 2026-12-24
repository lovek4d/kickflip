# The board sends every archived task's name

A page holds no archived task, so the server sends it each one's number, for the text that names it to draw as a link. Until now it sent only the ones some text named, which it found by searching every text of the board on each rebuild. That search, and the read of the whole archive after it, was more than half the work of reading the board. This supersedes what [Every task name on a page goes through the link seam](2026-12-18-2103-every-task-name-on-a-page-goes-through-the-link-seam.md) and [A key reads by its ref, live or archived](2026-11-25-1616-a-key-reads-by-its-ref-live-or-archived.md) say about which archived cards are sent and about reading the archive on each call.

## Decision

- **Every archived task's ref is sent, whoever names it.** `cards.mjs` `archivedRefs` gives them all, and the board carries them as `offBoard`. No text is searched for names on the server.
- **The refs are kept until the archive's file changes.** `files.mjs` `keptJSON` keeps what was made from the file, by the file's inode, size and time, and by the board's ticket source, which decides what a ref reads as.
- **A failed read keeps nothing and blanks nothing.** It is told as every failed read is, so work that writes or sends from the board still stops. A page's board shows the names the last good read gave.
- **The sync stamps each name by itself.** A patch carries `offBoard: {set, drop}`, the names that changed since, so archiving one task sends one name. As one part of the board it would have sent them all again.
- **A page from before this takes the whole board once.** A sync file that stamped `offBoard` as one part raises its floor, since that page's code reads no `offBoard` in a patch. A saved copy still reads right, its `offBoard` being the same shape with fewer names, so it needs no entry in `board/shapes/`.

A name the search never read now links too: one in a task's notes, or in a resolved question of a task off the board.

## Measured

On a copy of /hub-orchestrator's data (354 items, 2,097 archived), median of 25 runs in each of two rounds, processor time, run alone in the host's line with the load at about 6.5.

| | before | after |
| --- | --- | --- |
| reading the board (`readSnapshot`) | 140 and 144 ms | 64 and 54 ms |
| `buildBoard` with the kept threads | 43 and 48 ms | 52 and 43 ms |
| stamping the sync | 28 and 30 ms | 31 and 29 ms |
| the page's `linkContexts`, wall time in Node | 0.6 and 0.5 ms | 1.7 and 1.4 ms |
| names sent with a whole board | 602, 12.5 KB (2.9 KB compressed) | 2,097, 42.5 KB (10.3 KB compressed) |
| `data/sync.json`, without notes | 105 KB | 222 KB |

The built board was identical apart from `offBoard`, which kept every name it had. Of the 132,079 strings in the board's cards, threads and questions, each drawn through `linkText`, none lost a link and 14 gained one.

Considered:
- remembering the names found in each text: it keeps the search and its memory, for an answer that changes only when a task is archived;
- one stamp for the whole list: simpler, and it sends 42 KB for each archived task.
