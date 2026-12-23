---
status: accepted
---

# A board command loads the store only when it reads the cards

[The board CLI loads only what its command runs](2026-12-09-2100-the-board-cli-loads-only-what-its-command-runs.md) left every command importing `board/store.mjs` from the top of `board/commands.mjs`, and named splitting the store facade as the next cut. Splitting the facade alone cuts nothing: `cards.mjs`, `runs.mjs`, `questions.mjs`, `asks.mjs` and `settings.mjs` each import the others, with `worktree.mjs`, `headless.mjs`, `snapshot.mjs` and the hub's session modules, into one import cycle, so any one of them loads the whole cycle and what it reads, about 90 of the 96 modules `--help` loaded. Importing `cards.mjs` in place of `store.mjs` saves the facade file and nothing else.

Decided:

- **`commands.mjs` loads the cycle when a command needs it.** `store`, `runs` and `worktrees` are bindings (`board/command-store.mjs`) `runCommand` fills by dynamic import before it runs any command but the ones whose record says `noStore` (`waits`, `settings`, `slack`, `slack signature`, `script show`), which read no card. `--help` never calls `runCommand`, so it loads none of it. A `noStore` command that calls `store` fails at once on the CLI with `store` undefined.
- **What every command needs before it runs moved out of the cycle.** `siteDir` moved from `cards.mjs` to `files.mjs`; `commands.mjs` and `bin/board.mjs` take `BoardError` from `checks.mjs`.
- **The cheap commands' own paths leave the cycle by one edge each.** `settings.mjs` imports `cards.mjs` on use, for the two settings that read cards (the reviewers write and the description proposal). `bin/event-lines.mjs`, which `waits` loads, takes the marks from `marks.mjs` and imports `cards.mjs` when a line names a card.
- **`store.mjs` stays** as the facade the tests, the server and the hub's modules import. It costs one file; removing it touches every importer for no load saved.

Measured on the hub on 12/09 through `bin/kickflip.mjs` with the compile cache warm, 30 runs each on a quiet host (no other build or test running), median CPU (user + sys): `node -e 0` alone 210 ms; `--help` 350 → 300 ms, 97 → 60 modules; `waits` 340 → 300 ms, 98 → 62 modules; `settings` 360 → 310 ms, 97 → 60 modules. The module load above Node's own start fell from about 140 ms to about 90 ms. A command that reads cards loads the cycle as before.

`bin/entry-points.test.mjs` runs `--help`, `waits`, `settings` and `slack signature` with a preload that records each module loaded, and fails when one loads `store.mjs`, `cards.mjs`, `runs.mjs` or `worktree.mjs`.

Considered:

- each command importing the concept modules it uses, as the facade's split asked. While those modules form one cycle each import loads all of them, so it saves nothing; it only pays once the cycle is broken.
- breaking the cycle (cards ↔ runs ↔ questions ↔ asks ↔ settings ↔ worktree). That would let a command that reads one card skip the runs and the worktree, but it moves functions across the largest files in the repo. Left for a task of its own.
