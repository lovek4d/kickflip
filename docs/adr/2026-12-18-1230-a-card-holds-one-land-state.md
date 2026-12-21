# A card holds one land state

Status: accepted, 2026-12-18 (#1734). Amended by [Every surface reads the stored land
state](2026-12-20-1900-every-surface-reads-the-stored-land-state.md): the card, the waits, the land pass and the commands
read the stored land alone, and the migration stores a running land as landing.

Amends [A verified build left in Landing lands again](2026-12-10-0530-a-verified-build-left-in-landing-lands-again.md)
and [A land files main's fix once per failure](2026-12-10-2350-a-land-files-mains-fix-once-per-failure.md).

## Context

Where a verified build's land stood was worked out on every read, from its run records, its resume mark, its landing
marker, its lander's entry and its thread's latest status line. Each reader combined them its own way, and a card in a
combination none of them knew stopped: a builder resumed to fix its land wrote a "building" line, closed with
`builder done --next`, and once a block ended nothing launched its land, because its latest status line was no longer
the landing line.

## Decision

- **A card stores one land state**, `item.land` `{state, since, …}` (`stored.d.ts` `Land`), from its build's
  verification to its landing: `verified`, `landing`, `fixing`, `failed`, `unpushed` or `landed`. A card whose build
  isn't verified, or whose PR or branch went to review, has none.
- **One table names each state** (`land-state.mjs` `LAND_STATES`): who moves it, its words on the card, its Next, the
  commands that act on it and the states it may move to. A test fails a state missing one.
- **One module writes it.** `land-state.mjs` refuses a move the table lacks with a hard error: some step of the board's
  is wrong. A state the table lacks reads as failed, with that as its reason, never as no land.
- **Each step that changes a land writes it** (`land-moves.mjs`): the land as it starts, with its process (`run`); a
  refusal, as `fixing` while a builder has it, else `verified` again; a failed push; a wait on the base branch's own
  failing tests, with the tasks that fix it (`fix`); a lander that exited twice; a stop. `settleLand` reads the card's
  run records where no land runs any more, so a land whose process died settles on the board's next pass. A hand-back's
  own test run is no land and writes none.
- **The land pass takes a stored land that waits** (`landable.mjs`) as well as a build handed back: a closed, verified
  build lands again when its state says it waits, whatever its thread's latest line is. The landing line still counts
  for a card with no stored land.
- **A builder that stops without finishing leaves its land by why it was resumed.** Resumed for a failed land, its build
  is verified still and waits to land: the land tests it again. Resumed with the orchestrator's words, its work is
  unfinished, so the card has no land until it is verified again.
- **Migrations**: `land-state` gives each open card whose verified build waits to land its state, and leaves a card
  whose land runs to that land. `main-fix-bases` moves `data/main-fixes.json` to
  `{<ask event id>: {base, files}}`, so a failure is matched on its base branch too.

## Consequences

- The card and the orchestrator's waits still read the land step they read before (`land-step.mjs`). The table's words
  and commands are what they move to.
- Nothing stores how many times a land was tried. `land` takes a further field when something writes it.
- A handed-back card still lands with no stored land, so one the migration left out, mid-land as the new code started,
  isn't stranded.
