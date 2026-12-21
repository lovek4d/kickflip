# The page and the board compare stored fields, never drawn words

Status: accepted, 2026-12-21 (#1771)

Carries out [Workflow logic reads stored fields, never free text](2026-12-15-1538-workflow-logic-reads-stored-fields-never-free-text.md)
for words the app drew and then read back. Amends
[A task's state is stored where its sentence is written](2026-12-20-1636-a-tasks-state-is-stored-where-its-sentence-is-written.md),
which left comparing a whole line with the last one as it was.

## Decision

What decides something is a field beside the words. Rewording a line, a title or a reason changes only what it reads.

| What | Read from |
| --- | --- |
| Whether a hold or "main still fails" line repeats the last one | the line's kind and its `inputs`, which a kind marked `once` in `hub-lines.mjs` keeps (`keptInputs`, `saysSame`) |
| Whether the pull already refused a task for its title | the card's `refusedWhy`, the refusal line's whole reason |
| The reply count a queued push keeps as its body is rewritten | the queued push's `replies`, from `kickflip push --replies` |
| Whether pushes are on for this device | the device state's `pushes`, `on` or `off`, absent where it can take none |
| Whether swapping holds the host busy | the machine state's `cause` |
| What an In Progress card counts as in the glance's tally | `buildState`'s `kind`, returned beside its row's tone and word |
| Whether a glance lane is empty | `laneCards`' `empty` |

- **The exception is a review bot's boilerplate.** GitHub has no field for whether a review's body says anything, so
  `hub/review-words.mjs` strips it, and is the one place that does.
- **No migration.** A line or a queued push stored before this has no field, so a hold open across the upgrade writes
  its line once more, and a push queued then loses its "and N replies" if a new message rewrites it.

## Considered

- **A builder's progress line still skips a repeat by its whole text.** That text is the builder's own words, so it is
  the field: there is nothing behind it to compare.
