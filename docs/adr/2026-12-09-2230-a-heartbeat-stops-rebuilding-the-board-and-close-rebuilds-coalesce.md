# A heartbeat stops rebuilding the board, and close rebuilds coalesce

#1564. The counts from #1559 showed `watcher` as the part of `sharedBoard`'s key that moved most: `bin/wait-events.mjs` rewrites `data/watcher.json` with a `checks` count on each held pass, and the key held the file's mtime, so each heartbeat rebuilt the whole board (about 2 s of CPU at 200 cards).

## Decision

- **The watcher part of the key is what the board reads of the file.** `watcherStamp` (`board/shared-build.mjs`) is `since`, `exited_at` and `woke_at`, the marks `turnOf` and the board's activity read. A heartbeat changes only `checks`, so it serves the cached board; a start or exit still rebuilds.
- **Rebuilds coalesce while one runs.** A key that moves during a build starts no second build beside it. Callers wait for one build that begins when the running one ends and reads the files then, so every change made meanwhile is in it. A build never waits when none runs, so a tap's own write is read at once.

## Consequences

- A reader that asked during a build gets the next build, which holds the newer changes, not a second parallel one.
- No timed window: a fixed delay would make every reader wait it out, and builds last seconds, long enough to overlap on their own.
- `/api/rebuilds` (#1559) shows the `watcher` cause go and the count fall under bursts.
