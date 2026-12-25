# Work that isn't moving is blocked, paused or waiting

Status: accepted, 2026-12-25 (lovek4d/kickflip#2038).

## Context

"Held" covered a busy Mac, the usage pause, a block, a place in a line, a Merge or a review waiting on the owner, and
the Block button's own stored field. A reader couldn't tell from the word what would move the work again. The owner
approved dropping it on a review of the glossary, and on Start added: "busy should be paused".

## Decision

Three words say why work isn't moving:

- **Blocked**: it can't start or land until something named ends.
- **Paused**: something about the Mac or a limit has stopped it, whether it was running or about to start, and it
  carries on by itself once that ends. The usage pause, Pause hub, a busy Mac, and GitHub's hourly limit on a land.
- **Waiting**: it is in a line, or it is someone's turn. Never a busy Mac.

"Held" and "hold" go from what the owner reads and what agents are told: the board's screens and thread lines, the
pause and busy messages, the watcher's and hooks' words, command help, the skill and the glossary. A new message picks
its word by these meanings.

The press-and-hold gesture keeps its word, as does "hold" meaning to contain, keep or occupy (a file holds a list, a
job holds the turn). Names in the code and stored values stay (`held`, `held-ended`, `card-hold`), so nothing stored is
migrated. Thread lines already written keep their old words. Earlier ADRs keep theirs, titles included.

Only words changed: a busy Mac stops and starts the same work as before, in the same colours.
