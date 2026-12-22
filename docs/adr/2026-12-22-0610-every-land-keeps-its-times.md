# Every land keeps its times

Status: accepted (lovek4d/kickflip#1832)

Amends [A land keeps each of its test tries](2026-12-20-1910-a-land-keeps-each-of-its-test-tries.md): a try keeps its
end, and the tries of a land that is over are no longer lost.

## Context

How long lands wait for a test turn and how long they test was timed by hand, from thread lines. The card kept when each
try started and why, but not when it ended, how long the land waited before it, or how the land ended. A build handed
back or landed anew lost the tries of its land before.

## Decision

- **Each run of a land is one entry in `item.land.times`** (`stored.d.ts` `LandTimes`): when it was asked for, each wait
  to test, when it ended and how. It starts with the move to landing and is written by `land-state.mjs`, like the rest of
  the land.
- **A wait to test is one wait**: from asking for the test turn until the land has it and the host isn't busy, as nothing
  else is waited for before the rebase. Before a retest only the host can hold it. A land with nothing to test waits for
  none.
- **It ends when the commit is on the base branch**, or when the land stops short of it. `end` is a stored word of
  `LAND_ENDS`, read from the marks a refusal carries, never from its text. A land that says nothing, since its process
  was stopped or died, is `stopped` by the next move of its land.
- **The test runs are the tries already stored**, each now with its end. A land's own are the ones that started between
  its start and its end, so there is no second list and no second count.
- **Times and tries stay for good.** They go with the land through its moves. When the land is dropped or a landed card
  lands anew, they move to `past_lands` on the item, which goes with the task to the Done archive.
- **A hand-back's test run is a step of its own**, `hand_back_tests` on the item, so it is no try and no retest.
- **`figures` adds them up** (`land-times.mjs`), on the day a land ended: waiting to test, testing and landing, which is
  all the rest and makes them add up to the whole, then the test runs, the retests by why, and how the lands ended. The
  hand-backs' tests are a line of their own.

## Consequences

- Lands from before this have no times and are in no figure. Nothing fills them in.
- A land whose process died ends when the board notices, up to a minute later, or later still if its server was off.
- A pull request's own test run before its push is neither a land nor a hand-back, so it isn't kept.
- How many tasks one test run landed isn't stored: it is always one until lands are stacked, and the change that stacks
  them can store it.
