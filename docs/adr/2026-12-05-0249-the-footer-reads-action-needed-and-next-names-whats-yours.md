# The footer reads Action needed, and Next names what's yours

An In Review task ended its first footer line with "pending review" or "pending merge", while the row under it read "N open items" or Action needed and the Next line under the title said something else again. The owner, on #1432: "Should always say “Action needed” details only in next on live status line".

- **The footer says only that something is yours.** The row under the time reads orange Action needed for every action (`actionWords` in board/public/ui-cards.js), open questions and prototype picks included. Its link and tooltip are still the action's.
- **Next says what.** While the action is a pick, questions, a script, manual steps, a Merge or the owner's Done, the Next line reads "N open items" (a pick counts as one), "Run the script", "Run the steps", "Merge" or "Done" (an owner step in its own words). With several, it reads the first in the order open items, script, steps or Merge, Done, then "+N" (the order since follows the action: [A card's Next reads the order of its action](2026-12-07-1200-a-cards-next-reads-the-order-of-its-action.md)). The board sends the words as `ownerNext` (`ownerNextOf` in board/domain.mjs), apart from the stored `next`, which pushes, Needs you, waits and the open task's Next row keep reading. A builder line or other live status line keeps its place over Next.
- **Other actions keep their Next:** Implement, a draft's review and stalled.
- **In Review draws no "pending review" or "pending merge".** Its first line keeps the time, and draft or stale. A task waiting only on its reviewers has nothing under the time; their chips say it. The stored phases are unchanged.

This replaces [a card asking questions reads Open items, not Action needed](2026-11-12-2355-a-card-asking-questions-reads-open-items-not-action-needed.md) and the blue Open items of [planning phases read grey, and Open items reads blue](2026-11-15-2230-planning-phases-read-grey-and-open-items-blue.md), and amends [every lane has phases](2026-11-11-1200-every-lane-has-phases.md).

2026-12-05: open questions and picks read blue "N open items" in the footer again, and Action needed is only a tap that blocks the workflow: [questions alone read open items, not Action needed](2026-12-05-1414-questions-alone-read-open-items-not-action-needed.md).
