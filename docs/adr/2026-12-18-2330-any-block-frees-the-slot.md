# Any block frees the slot

The owner: "blocked in progress tasks should not take up a slot and should not continue working". A block of any kind already pauses the running builder, but the slot count skipped only a card blocked by a task, so builds held with "blocked until the builds queued before it land" filled every slot and nothing new could build.

## Decision

- **A card In Progress with any block takes no slot**: blocked by a task, until a condition, until a time, or by the owner. `domain.mjs holdsSlot` is the one rule, read by `pullOf` (the pull's count) and `pauseWork` (the resume's count). This extends [a blocked In Progress card takes no slot](2026-11-16-0300-a-blocked-in-progress-card-takes-no-slot.md), whose line that the owner's block and a blocked-until date keep their slot it replaces. `blockedIn`, which puts blockers first, stays on `blockedBy`.
- **A build paused by a block resumes only while a slot is free**, for the cause `held` (the owner's Block) as for `blocked`, so it never starts past the cap.
- **Not a block**: a card waiting for its tests or for a turn to land keeps its slot.

## Consequences

- As with a task block, the cap can briefly be exceeded when a block ends while every slot is taken; the build resumes when the next slot frees.
