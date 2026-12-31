# A task's own job ahead goes by "its own"

Status: accepted (lovek4d/kickflip#2200)

Amends:

- [One heavy job runs at a time on the host](2026-12-24-0130-one-heavy-job-runs-at-a-time-on-the-host.md): a wait's
  words don't name the task they are read on.

## Context

A task can have two jobs in the host's line at once, such as a benchmark and the tests behind it. A waiting job named
whatever was right ahead of it, so on that task's card it read as waiting on itself: "3rd in line, after T-12's
benchmark" on T-12.

## Decision

- **A job waiting on its own task's job calls it "its own"**: "3rd in line, after its own benchmark", and for a change's
  own test files, "until its own benchmark ends". The kind reads as it does after a task's name.
- **Its own is the same key on the same board**, both stored on the line's entries. An entry that is no task's, such as
  the base branch's build, is never anyone's own.
- **Only the waiting job's words change.** `turn`'s list, the audit log and `turn move` aren't read on the task's card,
  so they go on naming the task.

## Considered

- One line for all of a task's jobs. Each job's own line is true alone, and moves on as the one ahead ends.
- Naming the first job ahead that isn't the task's own. The line would leave out what the job waits on next.
