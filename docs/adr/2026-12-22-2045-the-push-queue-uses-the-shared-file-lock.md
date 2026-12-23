# The push queue uses the shared file lock

Status: accepted, 2026-12-22 (lovek4d/kickflip#1888). Applies [a lock names its holder, so only a dead holder's lock is taken over](2026-12-22-1405-a-lock-names-its-holder-so-only-a-dead-holders-is-taken-over.md) and [a failed read never counts as an empty file](2026-12-22-1406-a-failed-read-never-counts-as-an-empty-file.md) to `push/queue.json`.

## Context

The push queue had a lock of its own, an empty directory a waiter removed once it was 30 seconds old. Two waiters could both find it old, and the second then removed the first's new lock. Its read also counted any failure as an empty queue, so the next save dropped what was queued.

## Decision

- **The queue is saved under `withFileLock`**, and each save checks the lock is still its own.
- **A save is made only from a queue that was read.** A missing file is empty. Any other failed read stops the save and leaves the file as it is. Settings' count shows such a queue as empty.
- **A queue that doesn't parse has its bytes kept beside it and starts over empty**, as an edit of a board's file does. The same bytes are kept and logged once.
- **A push that went stays sent** when the older one queued under its tag can't be dropped: that is logged.
- **A flush that can't put back the pushes no device took says which are lost**, in the hub's log. Superseded by [a queued push leaves the queue only once it went](2026-12-22-2140-a-queued-push-leaves-the-queue-only-once-it-went.md).

## Considered

- **Stopping every save over a queue that doesn't parse.** No push would be queued, and notifications off would fail, until someone mended the file by hand.

## Left open

- An older kickflip's process still running takes its lock as an empty directory, which counts as free here, so the two don't exclude each other until it restarts.
