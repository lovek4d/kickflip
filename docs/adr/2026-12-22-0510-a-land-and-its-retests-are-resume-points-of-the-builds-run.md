# A land and its retests are resume points of the build's run

Status: accepted, 2026-12-22 (#1823)

Amends [A resumed run opens a new row when other lines came between](2026-12-16-2330-a-resumed-run-opens-a-new-row-when-other-lines-came-between.md), and reads the tries of [A land keeps each of its test tries](2026-12-20-1910-a-land-keeps-each-of-its-test-tries.md).

## Context

A land writes its lines on the build's own run. Only a builder's resume or a lander session's start was a resume point, so a land the board ran itself, and each time it tested again, kept writing in the build's first row, above every message since. The owner, on a task whose land ran for hours: "And there was a change to split that so it doesn’t get buried above like this no?"

## Decision

- **A land's start is a resume point.** Its "Landing: …" line (`runs.mjs` `landingLine`) stores `resume: {from: 'landing', notes_from: null}`. Every land writes it, the land after a failed one and a land that stops for the owner's Merge included, and it is written where the land itself starts (`finish.mjs` `landCard`), whichever command or pass asked for it.
- **So is each test run after a land's first.** `land-moves.mjs` `landTries` writes "Landing: testing again, main moved (<task> landed)" with `resume: {from: 'retest', why, base, landed}`. The why and base are the stored try's, not worked out again. A land's first test run writes none: the land's start covers it.
- **`landed` names the tasks that moved the base branch, by key.** A land stores its commit on its card's landing land (`land.sha`) under the land lock, as soon as the commit is on the base branch, so a land that then finds the base moved can match the base's new commits to cards that haven't closed yet. A commit no task of this board landed is not named. The page draws each key as its task's number now.
- **The rule for a new row is unchanged.** One opens only when another entry or a reply came between, reading "<agent> · resumed · landing" or "<agent> · resumed · testing again, main moved (<task> landed)"; the earlier row reads finished. The why is read from the stored field, never from the line's words.
- **A land keeps no notes**, so its row marks none, and the row before it marks its notes up to the next resume that does keep a length.

## Consequences

- A land's own wait line ("Waiting for #12 to land") is another entry, so a retest after one opens a new row.
- Land lines stored before this have no `resume`, so old threads draw as they did.
