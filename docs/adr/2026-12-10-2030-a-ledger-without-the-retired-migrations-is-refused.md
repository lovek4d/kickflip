# A ledger without the retired migrations is refused

Status: accepted. Amended by [upgrades from before 0.34.0 go](2026-12-31-2002-upgrades-from-before-0-34-0-go.md): the
release is now 0.34.0, whose migrations join the retired ones, `MIGRATIONS` holds those added since, and an import
refuses a board whose ledger lacks a retired id.

[Migrations run once per ledger, from one list](2026-11-17-0601-migrations-run-once-per-ledger-from-one-list.md) let a
migration go once `kickflip migrations` read "every ledger lists it". By 0.29.2 every one of the 6 hub and 19 board
migrations had reached every ledger on the owner's machine, the closed dotfiles board that lacked them having been
deleted. But the package is published, so another install may still hold a board or hub that never ran them. Keeping the
migrations, and the reads of the shapes they rewrote, for such an install would keep them forever.

- `board/migrations.mjs` `RETIRED` names the release that last runs them, `0.29.2`, and the retired ids by scope. Their
  entries, code and tests are gone; `MIGRATIONS` is empty, and `runMigrations`, the ledgers and `kickflip migrations`
  stay for the next one. A migration that later reaches every ledger joins `RETIRED` the same way, with the release
  that last runs it.
- `requireMigrated(scope)` runs before the migrations: the board server's before it takes its port, the hub's before
  its own. A ledger that lacks a retired id is refused with an error naming the ids and the way through:
  `npm i -g @lovek4d/kickflip@0.29.2`, start the board or hub once under it, then update kickflip again. The ledger
  is left as it was. A board server that refuses exits, and its log carries the message; the hub's start fails the
  same way.
- A new ledger gets every retired id, as its data needs none of them: a board with no `data/migrated.json`, and a
  manifest of boards with no `migrated` list. A manifest whose list lacks them but that has no boards gets them too, as
  there is nothing to migrate; one with neither boards nor list is left alone until the first start that has a board,
  as the runner did.
- A board or hub last started before the ledgers existed (0.17.3 and older) has no ledger, so it reads as new and
  starts without migrating. That release is a month older than this one, and the ledger is the only record of what ran.
- The release notes of the release that ships this name 0.29.2 as the minimum through this change's commit subject,
  which the release commit lists.
