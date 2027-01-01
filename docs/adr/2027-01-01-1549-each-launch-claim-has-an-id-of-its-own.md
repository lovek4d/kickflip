# Each launch claim has an id of its own

A stale claim is moved aside by a rename, and what was moved is then checked to be the claim that was read, so a claim
made in between goes back ([A launch is one exclusive claim](2026-11-18-2030-a-launch-is-one-exclusive-claim.md)). The
check compared the claimer's pid and the claim's time, which is in whole milliseconds. One process claiming a name twice
in a millisecond of the dead claim being written couldn't tell the new claim from the dead one, so it threw the new one
away and both claims won.

## Decision

- A claim is made with a random id, kept when its process's pid is noted, and the check compares it.
- The claimer's pid and the time are still compared: they are all that tells apart two claims written without an id, and
  they tell a claim whose pid was noted again from the one read before that.
