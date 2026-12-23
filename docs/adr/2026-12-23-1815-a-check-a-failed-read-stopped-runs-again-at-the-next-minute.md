# A check a failed read stopped runs again at the next minute

Status: accepted, 2026-12-23 (lovek4d/kickflip#1921). Extends [work a failed read stopped is never recorded as handled](2026-12-23-0200-work-a-failed-read-stopped-is-never-recorded-as-handled.md).

## Context

The minute's check runs the Auto check only when it has a reason to, such as a launch the last one left due. A file that couldn't be read before the check reached that point threw out of it, leaving no reason, so what was due waited until something else on the board changed. Lane settle and the Done archive run only on a change and at start, and had the same gap.

## Decision

- **`boardPass` remembers that a failed read stopped its last run** (`stopped()`, told by `isFailedRead`). Any other failure is logged and not tried again, as before.
- **The minute's check runs each stopped check again** that nothing else brings back: the Auto check, and the checks only a board change and the server's start run (`changeChecks`: ask filing, Lane settle, the Done archive, read marks and draft pruning; the last of these and ask filing since lovek4d/kickflip#1930). The other board checks run every minute anyway.
- **Ask filing reads the whole board** to find an unfiled ask, so a file that can't be read never counts as nothing to file. Its run at the server's start files without asking, and stays that way until one gets through.

A file that stays unreadable makes these checks fail, and log, once a minute until it reads.
