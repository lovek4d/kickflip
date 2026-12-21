# An answer shows on its card alone

The board had a strip above the lanes naming the asks Claude answered without making work, whose answer came after the
card's read mark. Since [every ask is a task card from the moment it arrives](2026-11-09-1900-every-ask-is-a-task-card-from-the-moment-it-arrives.md),
an answer is a line on its own card's thread, so the strip only copied it, and the owner never saw it show.

Decision: the board has no answers strip. An answer shows on its card, by the thread's unread mark and the lane it moves to.

- The built board sends no `answers` list, and no page code, style or read mark is kept for one.
- A card's `answered_at`, which nothing writes now, still reads as before: a card stored with it waits in In Review for
  the owner's Done.

This replaces the answer banner in [asks wait in a strip, then become Done items with their own thread](2026-10-29-1639-every-ask-is-a-card.md),
and the banner's part in [read marks live on the board](2026-11-05-0910-read-marks-live-on-the-board.md). The other ADRs
that name the banner describe the board as it was when they were written.
