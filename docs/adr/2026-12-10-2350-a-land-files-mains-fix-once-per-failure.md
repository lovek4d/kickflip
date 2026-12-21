# A land files main's fix once per failure

Amended by [A card holds one land state](2026-12-18-1230-a-card-holds-one-land-state.md): `data/main-fixes.json` is
`{<ask event id>: {base, files}}`, and a failure matches on its base branch too.

Amends [A land excused by main's own failing tests files main's fix](2026-12-10-0100-a-land-excused-by-mains-own-failing-tests-files-mains-fix.md)
and [A land failing on main's own test blocks on main's fix](2026-11-17-0519-a-land-failing-on-mains-own-test-blocks-on-mains-fix.md).

`mainFix` found an earlier report of main's failure only by an open task whose title named the failing file. Triage
renames the ask it files and folds repeats into another task, so every later land on the same broken main missed it
and filed another ask in New: one failing test on main filed six in a day, each folded by hand.

## Decision

- **The land remembers the ask it filed** (`finish.mjs` `mainFix`): `data/main-fixes.json` maps each failing test
  file to the event id of the ask filed for it.
- **It follows that ask to its task**: the card the ask became (`cards.mjs` `askCardOf`), whatever its title, or the
  task it was folded into (`data/ask-links.json`). While that task is open, other than the landing card, the file is
  covered and files nothing.
- **The failure ends with its task**: a record whose task is closed, cancelled, archived or gone is dropped, and the
  next failure of that file files once again.
- **The title match stayed as the fallback** for a file with no live record, such as a fix card filed by hand, until
  [a command's result is read from its exit code and JSON](2026-12-21-0140-a-commands-result-is-read-from-its-exit-code-and-json.md)
  dropped it: such a file now files one ask, which triage folds into that card.
- **Only the uncovered files are filed**, in one ask recorded against each of them. A held land
  (`waitOnMainFix`) blocks on every covering task and on the ask it filed.
- **An excused land leaves one line on each covering task** (`main-still-fails`, blue, with the Filed mark), naming the files it still
  fails on, and none when the task's newest such line names the same files.

## Consequences

- Repeats no longer reach New, so there is nothing for triage to fold.
- A status line's words are its only stored form, so the line names only the files, not the land that went on: its
  repeat check compares words.
