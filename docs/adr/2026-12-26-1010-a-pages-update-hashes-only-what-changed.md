# A page's update hashes only the threads and notes that changed

[Threads ride the board's sync](2026-11-14-1340-threads-ride-the-boards-sync.md) and [notes ride it too](2026-11-15-1200-notes-ride-the-boards-sync.md). Each time the board was stamped for a page, `sync.mjs stamp` wrote every thread and every task's notes out as text and hashed it, to learn which had changed: on this board about 6 MB of threads and 2 MB of notes, almost all of it unchanged. A thread that changed had its old lines hashed a second time, to tell an append from an edit.

## Decision

- **Each record remembers what it was made of.** `sync.mjs` keeps, for the process's life, the thread, notes or packs each record was last made of, keyed by the record itself. One that reads the same is not hashed. A record read from `data/sync.json` has none, so a restarted server hashes everything once.
- **Read the same means the same object, else the same value.** `node:util isDeepStrictEqual` answers at once for the same object, which a kept line usually is. Identity alone isn't enough: what a build adds after the [thread cache](2026-12-09-1325-a-rebuild-recomputes-only-the-threads-that-changed.md) (a builder's line, a running step, a wait's mark) is a new object each time, and a thread computed again is new objects all through, so more than half of this board's threads would still be hashed on every build.
- **An append is told by comparing the old lines,** not by hashing them again. The thread is still hashed once, whole, as `data/sync.json` keeps one hash a thread, which a restarted server checks.
- **A kept thread is frozen all the way down.** A message that is the same object is taken to read the same, so its answers, replies, refs and files must not change in place. `thread-cache.mjs` freezes them with `files.mjs frozen`, and `thread-cache.test.mjs` holds it.

The sync file, the numbers and the patches are as they were.

## Measured

One `stamp` on a copy of this board's data (347 tasks, 5.6 MB of threads, 1.9 MB of notes), on a host with load about 11, so provisional:

| | before | after |
| --- | --- | --- |
| nothing changed | 34 ms, 9.8 MB hashed | 15 ms, 2.1 MB |
| one line added to the longest thread | 31 ms, 9.9 MB | 15 ms, 2.2 MB |
| the first after a restart | 29 ms, 9.8 MB | 29 ms, 9.8 MB |

What is still hashed is the cards, questions and other parts of the board, new objects on each build. Both sent the same threads and notes. Freezing every thread all the way down took 3.5 ms, against 0.4 to 1 ms for the messages alone, and is paid only as a thread is computed.

## Consequences

- A write into anything a cached thread holds throws, including what it shares with the snapshot.
- A line compared by value ignores the order of its fields, which the page doesn't read.
