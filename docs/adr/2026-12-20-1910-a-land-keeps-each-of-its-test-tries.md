# A land keeps each of its test tries

Status: accepted, 2026-12-20 (#1786)

Amends [A card holds one land state](2026-12-18-1230-a-card-holds-one-land-state.md), which stored no tries, and
[A landing card's live line says what its land waits on](2026-11-19-0559-a-landing-cards-live-line-says-what-its-land-waits-on.md).

## Context

Lands queue, but as many test at once as the hub's Maximum parallel test suites says. With more than one, the first to
land moves the base branch under the others, and each of those rebases and tests again. The card read "Testing" each
time, and nothing kept how often a build was tested or why. The owner chose to count and show the tries, with no lock.

## Decision

- **Each test run of a land is a try on the stored land**, `item.land.tries`, a list of `{at, why, base?, result?}`
  (`stored.d.ts` `LandTry`). It is stored as the tests start, once the land has its turn, so a wait is no try. A land
  whose commit already passed on the base as it is runs no tests and adds none.
- **`why` is a stored word**, worked out from the try before it (`land-state.mjs` `startTry`): `first`; `stopped`, when
  that one never ended; `tests-failed`, when it failed; else `base-moved`, with the branch, or `build-changed`.
  A failure is the reason even when the base moved too: the land would have tested again anyway.
- **`result`** is `passed`, a failure the base branch shares and excuses included, or `failed`.
- **The tries go with the land through every move** and stay on the landed card. They start again when a card with no
  land gets one (its build started over, or handed back to be verified again) and when a landed card lands anew.
- **The card says the try from the second on, while it tests**: "Landing: testing (try 2), main moved". The words are
  the `landing` state's in `LAND_STATES`, and the live line of a builder's open run adds its test progress to them.

The order lands go in is unchanged.

## Consequences

- Retests can be counted from the landed cards, by why.
- A build handed back to be verified again loses the tries of its land before; the thread keeps those runs' start and
  result lines, without why.
- A hand-back's own test run and a pull request's are no land's, so neither is a try.
