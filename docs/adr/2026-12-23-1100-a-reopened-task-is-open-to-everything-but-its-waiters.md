# A reopened task is open to everything but its waiters

2026-12-23

## Context

A built card's `finished` is true in Done and also for a reopened card, or one a Next holds after it closed, so that the tasks waiting on it aren't blocked again. Readers that meant "this task is closed" read it too. The land pass dropped a reopened task's new build, which then read "Verified, waiting to land" with nothing to land it.

## Decision

- **`finished` answers only for the waiters**: whether a task waiting on this one is still blocked, and whether the things a first close did once (unblocking them, closing the ticket) are done.
- **Whether a task itself is closed is `lane === 'done'`** as drawn, which the owner's Done sets before the board stores it. The land pass, its stopped lands, helpers, bumps, Merges, blocks, cut-off builds and the open-task list read that.
- **A reopened task whose PRs have all merged has no Merge**: those are an earlier round's, and recording them merged would close it.
