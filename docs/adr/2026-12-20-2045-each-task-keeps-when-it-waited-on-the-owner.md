# Each task keeps when it waited on the owner

Status: accepted, 2026-12-20 (#1784)

## Context

A task's time from made to closed mixes agents working, the owner being waited on and time in a queue. Questions keep
when they were asked and resolved, but the mark that a task waits on the owner's Implement or Done is removed at the
tap, and a Merge or a Done that the board works out from the task's state has no mark. So nothing could say how much of
a task's time was spent waiting on the owner.

## Decision

- **Each stretch a task waits on the owner is kept in `owner_waits` on its item** (`stored.d.ts` `OwnerWait`): the kind
  of action it waited for, from when, to when. It goes with the task to the Done archive, and nothing deletes it.
- **The board server writes it from the task's action**, on each board change and each minute (`owner-waits.mjs`).
  Several commands, taps and polls end a wait, a merge on GitHub among them, and all of them show in the action. So
  every Action needed counts: Implement, Done and Merge, and also a script to run, manual steps, a draft to review, a
  stalled task and a drafted reply. A wait starts when its mark or its verified branch says it did, else when the
  server sees it.
- **A question's wait is the question's own `asked_at` and `resolved_at`**, not kept a second time.
- **`figures` splits each closed task's time**, on the day it closed (`task-times.mjs`): waiting on the owner, agents
  working and in a queue, which add up to the total. Waits that overlap count once. A moment an agent works is the
  agents', even with something open to the owner, since the task moves on. In a queue is all the rest: a wait for the
  orchestrator, a build slot, a block, or a land and its tests.
- **An agent's time here is from its run's start to its end**, not the working time the runs figure adds up, since the
  parts must cover the clock. Two agents at once count once.

## Consequences

- For the time before this, only question waits are known: an earlier wait for Implement, Done or Merge counts as in a
  queue.
- A run whose end isn't known counts for nothing, so its time reads as in a queue.
- An open task is in no figure until it closes.
- The time a reopened task spent in Done, between its first close and its reopening, counts as in a queue.
