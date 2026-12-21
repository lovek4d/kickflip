# Every surface reads the stored land state

Status: accepted, 2026-12-20 (#1785)

Amends [A card holds one land state](2026-12-18-1230-a-card-holds-one-land-state.md),
[One land step decides a verified card's land](2026-11-14-0725-one-land-step-decides-a-verified-cards-land.md),
[A land step reads landable's skips](2026-11-14-0031-a-land-step-reads-landables-skips.md),
[A verified build left in Landing lands again](2026-12-10-0530-a-verified-build-left-in-landing-lands-again.md) and
[A land pushes before it cleans up](2026-12-02-1100-a-land-pushes-before-it-cleans-up.md).

## Context

A card stored its land and the built card carried two: `landState`, the stored one, and `land`, a step worked out from
the run records, the lander's entry, the resume mark and git. The status line, the waits and the commands read the
second, with words of their own (`LAND_WORDS`) beside the table's. A card whose stored land had failed could still read
"Lander starting". `lander` and `builder resume` looked at records and entries, so each refused lands the table said it
takes.

## Decision

- **The built card has one land, the stored one.** `it.land` is `item.land` while it is unfinished, else null.
  `landState`, `landOf` and `LAND_WORDS` go, and the words, the tone and the Next of a state come from `LAND_STATES`
  alone.
- **What holds a waiting land is its own fact**, `it.land.hold` (`land-step.mjs` `LAND_HOLDS`): a lander at it, a hold on
  launches, a block, an open question, a worktree that is gone. It is worked out on each read and never stored, since
  each part changes without the land moving. `it.landLine` is the line a card draws, `{words, since, tone}`: the hold's
  words over the state's, except that an unpushed land keeps saying so until a lander runs.
- **No land line while a run says more.** A builder or lander with an open record draws its own line. A failed land
  draws its reason even over an open record, whose run was stopped.
- **The land pass takes a stored land that waits, and nothing else.** A build handed back and verified with no stored
  land is no longer picked up from its records: `builder verified` stores one, and the `land-state` migration gives one
  to each card from before, a running land included, as `landing` with its process.
- **A lander that exits twice stores the land as failed.** The entry's `handedBack` mark goes for landers. One whose land
  was unpushed keeps git's reason in the failure.
- **A land that stopped before its push is stored as unpushed** where it settles (`settleLand`), so no reader asks git.
- **A build waiting on the orchestrator's check has no land and reads as handed back**: it waits as `calls` or
  `checking`, in Orchestrator review. Once verified, its phase is Landing.
- **The waits say the land's state** (`landWait`): `land-fix` for one its builder fixes, owed once that builder stopped or
  went silent and in the board's hands while its resume is marked; `stale` for a failed or unpushed land or a worktree
  that is gone; `checking`, owed by nobody, for any other. One wait stands for the land and its stopped builder.
- **`lander` and `builder resume` take a land whose state's `commands` name them.** Both refuse a running one and name
  `land stop`. `lander` on a land being fixed drops the resume its builder waited for and lands the build as it is.
  `builder resume` takes a build that closed with no hand-back mark too. The `rerun` mark says only that a resume is due,
  and no surface reads a land's state from it.

## Consequences

- A push made by hand leaves the land unpushed until its next land, which finds the commit on origin and finishes.
- `data/landers.json` still says which lander runs and whether its relaunch is spent.