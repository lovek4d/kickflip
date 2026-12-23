---
status: accepted
---

# Each command is declared once, and its tool and help are made from it

A board command was described in several places: its arguments and flags in `COMMANDS`, whether a flag takes a value in one list by flag name, which flags are text or paths in two more, its rules in lists by command name, its MCP tool in `mcp-tools.mjs`, its help in a usage file. A change to a flag was reworded in each. Of the 52 commits in 400 that changed a tool file, 48 also changed the help, and five flags had reached no help at all.

Decided:

- **A command is one record**, in its group's file (`board/*-commands.mjs`): what it does (`says`, `more`), its `args`, its `flags`, its rules and its `run`. `board/command-record.mjs` gives the form and the pieces it is written from. `runCommand` reads the record, `board/mcp-schema.mjs` makes the MCP tool from it and `board/bin/help.mjs` the `--help`. Nothing else describes a command, so a flag can't be missing from its tool or its help.
- **Words are written once.** `says` is short and reads in both the tool and the help; `more` is what only the help adds after it, and never repeats it. Tool text is read by every session on every start, so it stays the shorter of the two. A tool whose help holds much more points to it (`helpHas`).
- **Each field has a kind**: text, path, switch, minutes or retired. The kind gives the tool its field's type, the CLI whether the flag takes a value, and the server which values must be absolute paths. argv is read before its command is known, so a flag name is a switch on every command that takes it or on none, and the table refuses to load otherwise.
- **A rule is a field** of the record (`needsSite`, `noStore`, `refusesCopy`, `writes`, `acts`, `said`) or of the flag it is about (`shown`, `to`, and `said` on `item set`'s), where it was a list of names beside the table.
- **A text the CLI takes as every word left** (`builder call`'s, `ask`'s) is one argument with `rest`: one text to a tool, however many words argv splits it into.
- **A retired flag stays declared**, as `retired`, so that its refusal can say what replaced it. No tool or help names it.
- **`required` shapes the tool's schema and the help's signature.** Each command still makes its own refusal, which often says more than that a flag is missing.
- **The help's layout is the code's.** The signature shows the arguments and the required flags, then `[flags]`; each argument and flag has a line of its own below, wrapped at 118 columns.

This replaces one line of [Agents call the board through its server's MCP endpoint](2026-12-05-1030-agents-call-the-board-through-its-servers-mcp-endpoint.md): "Tools are written by hand, per role". Its reason was a schema generated from argv, which merged two fields into one and broke `builder progress`: argv carries no types and no field names. A record is written by hand and names each field and its kind, so nothing is guessed. The tools a role lists are still written by hand (`ROLES`).

It also replaces how [board.mjs help is per command](2026-12-04-2000-board-cli-help-is-per-command.md) finds a command's lines: they were cut from one usage text, and are now made from the record. What each `--help` call prints is unchanged: the index, one command, or a group's signatures.

Considered:

- generating the help from the tool alone, with no `more`. The help carries limits and side effects a tool leaves out to stay short, and the refusals print it.
- refusing a missing `required` flag in `runCommand`. Several commands refuse with what to write there, or with a board refusal's exit code, which scripts read.
