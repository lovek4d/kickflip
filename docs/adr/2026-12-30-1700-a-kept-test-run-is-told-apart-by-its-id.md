# A kept test run is told apart by its id

Status: accepted (lovek4d/kickflip#2164)

Amends [Each repo's test time limit adjusts itself](2026-12-22-0700-each-repos-test-time-limit-adjusts-itself.md).

## Context

A run called normal is kept as one of the runs its limit follows, unless it was kept already as it ended. "Already" was
decided by the time it ended, to the millisecond. Two runs can end in the same one, so a long run could be taken for a
short one already kept and dropped, and the next passing run lowered the limit it had just raised.

## Decision

A run that went past its limit is kept with the id it had there, and only a kept run with that id counts as the same
one. When a run ended says nothing about which run it is.

## Consequences

- A run that stayed within its limit is kept with no id, since nothing asks about it again.
- A run that passed past its limit before this change and is answered after it is kept a second time, which costs the
  ten runs their oldest one.
