---
status: accepted
---

# The board CLI loads only what its command runs

A board CLI call (`kickflip board --site <route> <command>`) cost 0.3-0.55 s of CPU, measured on the hub on 12/09: Node's start about 0.13 s, then the modules every command imported, up to 0.45 s, and the command itself 0.02-0.2 s. Agents make hundreds of these calls a day from Bash. The board server's MCP tools run the same commands in its own process, which has them loaded already, so this is about the CLI.

A CPU profile of `--help`, the cheapest call, put the load in three places: compiling the modules' source (about 70 ms); `node:http`, whose import as an ES module reads every export, one of them a lazy getter that loads fetch's undici (about 47 ms), imported only by `board/render-check.mjs` for the page checks of `question add` and `visual add`; and a `new Intl.Collator` made as `shared/a-to-z.mjs` loaded (about 17 ms). The call went through `bin/kickflip.mjs`, whose own commands added their modules to the board CLI's.

Decided:

- **`bin/kickflip.mjs` is the entry.** It keeps the usage header and turns on Node's compile cache (`module.enableCompileCache()`, in the OS temp folder, Node 22.1 and later) before it loads anything, so every module after it loads compiled from the cache once a call has compiled it. `board --site` loads `board/bin/board.mjs` alone; any other command loads `bin/kickflip-commands.mjs`, the commands that were the rest of the file. Node keys the cache by each file's contents, so an edited module is compiled again.
- **A command's own modules load when it runs.** `board/commands.mjs` imports at its top what every command shares: `store.mjs` and the modules it reads ([A board command loads the store only when it reads the cards](2026-12-09-2316-a-board-command-loads-the-store-only-when-it-reads-the-cards.md) now loads the store on use too). A module only some commands use (the page checks, finish, stop, Slack, schedules, timing, the brief, recommend, the arch review, the prototype base, the waits and inbox lines) is a dynamic import in those commands. The page checks load when a check runs, not when `question add` starts.
- **The A–Z collator is made on its first compare** (`compareAToZ`).

A test runs `--help` and `waits` through `bin/kickflip.mjs` with a preload that records each module loaded, and fails when either loads `node:http`, the page checks, finish, the Slack store or `kickflip-commands.mjs`, or runs without the compile cache.

Considered:

- a command table that names each command's module, with `board.mjs` importing it by name. Every command calls `store.mjs`, which is a facade over the cards, runs, questions, asks and settings modules and loads 88 of the 110 modules a call loaded, so moving each handler to its own file saves nothing until `store.mjs` itself splits. Left for a task of its own.
- `NODE_COMPILE_CACHE` in the shebang (`#!/usr/bin/env -S NODE_COMPILE_CACHE=… node`). It needs a fixed path, and `node bin/kickflip.mjs`, as the tests and the hub run it, skips the shebang.
