# A command refuses an extra word

lovek4d/kickflip#2256. Extends [kickflip refuses a flag it doesn't know](2026-12-31-0008-kickflip-refuses-a-flag-it-doesnt-know.md).

A word beyond what a command takes was passed over: `kickflip init dry-run`, with no dashes, installed, and `uninstall` and `update` did the same.

## Decision

- **Each command says how many words it takes** (`bin/flags.mjs` `WORDS`), and refuses any beyond that before it does anything, as it does an unknown flag: it names the word, prints the command's usage and exits 2.
- **A command that reads its own words keeps doing so**, where its refusal says more than the count: `join` gives the `--name` line to run, `attach` lists the boards and `board` says how a board is opened.
- **An unknown flag is named first**, alone, since the word after it may be its value.

## Consequences

A test runs every example in the usage and the docs through the check.
