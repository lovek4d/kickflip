# Work a failed read stopped is never recorded as handled

Status: accepted, 2026-12-23 (lovek4d/kickflip#1906). Extends [a failed read never counts as an empty file](2026-12-22-1406-a-failed-read-never-counts-as-an-empty-file.md).

## Context

A failed read stops the work it would mislead, for the next pass to try again. In some places nothing did: the pass had already recorded the work as handled, or nothing would ask for it again.

## Decision

- **A failed read is told apart by the error's code** (`isFailedRead`, `shared/sure-read.mjs`), never by its words. A refusal for any other reason is handled as before, or it would refuse and post its line on every pass.
- **A rebase or fix run a failed read stopped isn't recorded** in `rebases.json` or `fixes.json`, so it stays due. It posts no line; the board's log says why.
- **A launch a failed read stopped stays tracked with no process**, as a held launch is, and the minute's check launches it.
- **A split Parent whose ticket's close a failed read stopped is marked** in `data/split-closes.json`, and the hub's check tries it again. The mark is a file of its own because an item file may be what couldn't be read.
- **A script run whose process id file can't be read is left as it was.** Only "no such file" means its runner wrote none.
