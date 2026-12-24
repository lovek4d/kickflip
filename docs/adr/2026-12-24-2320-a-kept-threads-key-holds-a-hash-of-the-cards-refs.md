# A kept thread's key holds a hash of the cards' refs

[A rebuild recomputes only the threads that changed](2026-12-09-1325-a-rebuild-recomputes-only-the-threads-that-changed.md) keys each kept thread on every card's ref, since a line may name any card. That text was written whole into every thread's key, so checking a kept thread cost more as the board grew.

## Decision

- **The refs go into a key as their SHA-256.** `board/thread-cache.mjs` hashes the refs' text once as a build starts. A changed ref changes the hash, so every thread is computed again, as before. A short number for each set of refs seen would need that list kept and cleared; a hash keeps nothing.
- **The board no longer works out Claude's newest write.** `checks.claudeAt` had no reader on a page, so it, `checksOf`'s inputs for it and the snapshot's `replyAt` (a listing and a stat of every reply file on each read) are gone. This supersedes what [the event log and threads are parsed once](2026-11-16-0205-the-event-log-and-threads-are-parsed-once-and-archived-cards-agent-files-go-unread.md) and [boot lists replies once](2026-11-16-0200-boot-lists-replies-once-and-skips-done-cards-agent-files.md) say about `claudeAt`.

## Measured

On a copy of /hub-orchestrator's data (353 items), median of 25 runs, processor time, run alone in the host's line with the load at 10 to 19, so provisional. The built board was identical before and after, apart from the dropped `checks.claudeAt`.

| | before | after |
| --- | --- | --- |
| `buildBoard` with the kept threads | 149.5 ms | 90.3 ms |
| listing and stating 609 reply files, each snapshot read | 8.0 ms | gone |

A build with no kept threads took 179.8 ms.
