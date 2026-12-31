# Upgrades from before 0.34.0 go

Status: accepted, 2026-12-31 (lovek4d/kickflip#2277). Amends [A ledger without the retired migrations is
refused](2026-12-10-2030-a-ledger-without-the-retired-migrations-is-refused.md).

## Context

Every start of a board server took a lock for each migration, to find it had run long ago. Beside the ledgers, the hub
and the page kept start-up moves of their own for older data, and the board still read events nothing sends. Every
ledger on the owner's machine lists every migration that shipped in 0.34.0 or before, closed boards included.

## Decision

- **Every migration that shipped in 0.34.0 or before is retired**: its code and tests go, and its id is in `RETIRED`,
  whose release is 0.34.0. One added since stays in `MIGRATIONS`.
- **A new board starts keeping its messages' records as it gets its ledger.** It got that from `stored-messages`, the
  one retired migration that wrote on a board with nothing to migrate.
- **An older install goes through 0.34.0**: `npm i -g @lovek4d/kickflip@0.34.0`, start the hub and its boards once, then
  update. One from before 0.29.2 goes through 0.29.2 first, as 0.34.0 refuses it.
- **An import refuses a board an older kickflip exported**, naming the same way through, before it places anything.
  A hub zip with one such board places none. An import used to convert the old shapes itself.
- **Start-up moves outside the ledgers go where nothing writes what they read**: the hub's move of each board's Triage
  overnight switch, its dropping of quiet hours, polling windows and pushes queued with no kind, and its move of repo
  copies out of a kickflip folder's `.repos`; and the page's moves of its older storage keys.
- **The board no longer reads `ask-edited`**, which nothing has sent since [a New ask lost its
  Edit](2026-11-18-1000-a-new-ask-has-no-edit.md). An ask reads as it was sent.
- **Commands with no caller go**: `kickflip codex-share`, `land --dir` and `board/bin/agent.mjs`. The Hub page sets
  Codex's share.

## What stays

- `migrateCellarNode`: a command recorded today can still name a Homebrew Cellar path, which the next Node update deletes.
- `moveSubscriptions` and the migrations in `MIGRATIONS`, all newer than 0.34.0.
- The reading of stored values a board on 0.34.0 can still hold and no migration rewrote, such as a task's `earlier`
  go-ahead.

## Consequences

- A device that hasn't opened a board since before the storage moves loses an unsent draft kept under an old key.
- A board with no ledger still reads as new, so one last started on 0.17.3 or older starts without migrating.
