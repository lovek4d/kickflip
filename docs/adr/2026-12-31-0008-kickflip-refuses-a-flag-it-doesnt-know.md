# kickflip refuses a flag it doesn't know

A flag no `kickflip` command knew was read as one taking a value: it was passed over in silence and took the word after it. `kickflip init --dryrun` installed, and in `kickflip init --x --dry-run` the `--dry-run` was lost.

## Decision

- **Each command names the flags it takes** (`bin/flags.mjs`), and refuses any other before it does anything: it says which, prints the command's usage and exits 2.
- **A flag that takes a value refuses** when the next word is missing or is itself a flag. A value may still be empty, a number below zero, or words that start with dashes.
- **A flag with one dash is refused too**, since `-n` asks for a dry run in other tools.
- **`--help` and `-h` print the command's usage** and do nothing else, whatever else is on the line.
- **The usage is the header of `bin/kickflip.mjs`**, the command's own blocks of it, so help and a refusal say what the file does.
- **`kickflip board --site` keeps its own check** (`board/command-flags.mjs`), and `kickflip board` its own refusal, which says why it takes none.

The board CLI's commands each declare their flags on a record that also gives their MCP tool and its help. The setup commands have no such record, so they take only a table of names.

## Consequences

A new flag goes in the table and in the header. A test runs every flag the header and the docs name through the table.

`kickflip init` no longer takes `--force`, which did nothing.
