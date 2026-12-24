# A rebuild recomputes only the threads that changed

#1565. [The board server counts its rebuilds](2026-12-09-2100-the-board-server-counts-its-rebuilds.md) to aim the cuts that follow it. Inside a build, `threadOf` (board/domain.mjs) leads the compute: `buildBoard` runs it twice for every card (once for the card's waits and once for the thread the page shows), and every build ran it again for every card, though most cards' threads had not changed.

Amended by [a task's thread is one module that knows no lane](2026-12-24-2230-a-tasks-thread-is-one-module-that-knows-no-lane.md): a build makes one thread of a task, with no topic in it, and a run's record is keyed by identity as a line is.

## Decision

- **A cache per board, for the process's life.** `board/thread-cache.mjs` `threadCache()` stands in for `threadOf`. `readSnapshot` passes each board's cache as `snapshot.threadOf`, which `buildBoard` calls in `threadOf`'s place. The board server keeps it for its life; a CLI command's build fills a cache it throws away on exit.
- **The key is everything threadOf reads.** `THREAD_INPUTS` lists `threadOf`'s parameters with the part of the key that covers each, and its test fails when `threadOf` takes a parameter the list lacks. The key holds:
  - each thread line by identity when it is frozen, else by content. `files.mjs` `readLog` parses a thread file again only when its stamp (inode, size, mtime) moves, and hands back the same frozen line objects until then. Identity stands for the stamp the notes asked for: a stamp taken in a separate `stat` could pair with other lines than the ones read, and stay wrong until the next write.
  - which wait lines `waitsOver` ends, since it asks whether each wait's process still runs: the one input that is neither a file nor an argument.
  - the card's events and its asks' (with their replies and edits), its topic's answers, its script events, its events' Working and delivery marks, and whether each mark is in the session's turn rather than the turn itself, so a watcher's wake recomputes only the threads whose marks it crosses.
  - of the card's questions, only the fields `threadOf` reads (`questionKey`): id, words, `round_of`, resolution, and the options' ids and labels. The other fields (take previews, option descriptions) were about half a megabyte of each build's key and cost about as much to serialise as the cache saved.
  - every card's ref, since a line may name any card. A new or renamed card recomputes every thread.
  - the rest whole: `actedAt`, `clearedAt`, `noReply`, `fromAsk`, `sorted`, `links`, `agents`, `moved`.
- **buildBoard's two threads of a card share their key.** The two calls differ only in `agents` and `turn`, so the second call reuses the first's key for everything else.
- **A kept thread is frozen.** Every build after shares it. `markWaitStarts`, which wrote each wait's state into the thread's messages, now returns new messages. Another write into a cached message throws instead of leaving a stale state for the next build.
- **What a build does not read is dropped at the next one.** Each build passes one `cards` map to all its threads, so a new map starts a new build.

## Measured

On a copy of /hub-orchestrator's snapshot (206 cards), on a busy host (load 11 to 13), so provisional. Warm builds were run back to back on fresh reads:

| | `buildBoard` per build |
| --- | --- |
| without the cache | 190 to 210 ms (`threadOf` about 33 to 41% of it) |
| with the cache | 132 to 147 ms (its key about 14%) |

An unchanged rebuild computed no thread. A rebuild while the live board was being written computed only the changed cards (3 of 380 threads). Each cached build equalled the uncached build.

Read through the server's rebuild time, the cut is smaller: the snapshot read, not `buildBoard`, is most of a rebuild's milliseconds.

## Consequences

- A new `threadOf` input is a parameter (its test fails until the key covers it) or a new read inside it. A new read inside `threadOf` (another question field, another process check) must join the key by hand, or the cache serves a stale thread.
- To stay under its size ceiling, `domain.mjs` lost `waitsAgainLine` to its one consumer, `bin/event-lines.mjs`.
