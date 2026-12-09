# The board server counts its rebuilds

#1559. The hub-orchestrator board server ran at 28-55% of a core, and each `sharedBoard` rebuild costs about 2 s of CPU at 200 cards, but nobody knew how often it rebuilt or why. The cuts planned next (a heartbeat that stops rebuilding, coalesced close rebuilds, a per-thread view cache) need that count to aim at and to show they paid.

## Decision

- **Count each build.** `sharedBoard` hands each build it starts to `board/rebuild-stats.mjs`, which records, once the build resolves, its time in ms, its cause and the request that asked for it. A build that fails is not counted. Behaviour is unchanged.
- **Cause is the key parts that moved.** The build key is a list: the data version, the outside data, and the stamps of the replies folder, `acted-on.json`, `working.json`, `delivered.json` and `watcher.json`. The cause is the names of the parts that differ from the build before (`first` for the server's first). The data version steps on any write, so the request that asked is recorded beside it: the server wraps each request in `askedBy("<METHOD> <path>")`, and a build outside a request (the minute's checks, a watcher pass) names `board`. The reader that finds the key stale pays for the build, which is not always the writer that staled it; the count says who paid, not who wrote.
- **A rolling summary.** The last ten minutes are kept in memory and summarised at `GET /api/rebuilds`: the count, rebuilds per minute, total, p50 and p95 ms, and the top five causes and requests. It is not stored: a restart starts it empty.

## Consequences

- The cuts planned next can read the causes before and after their change.
- Concurrent builds are each counted with their own time; the time is wall-clock, so a build that waits on a busy host reads long.
- The file the server keeps the logic in is past 48 KB, so the module is its own file and the server holds only the hooks.
