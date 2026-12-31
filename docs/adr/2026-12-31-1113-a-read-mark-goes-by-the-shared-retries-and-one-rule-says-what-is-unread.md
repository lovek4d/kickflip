# A read mark goes by the shared retries, and one rule says what is unread

The owner: "messages don't seem to be getting marked as read, perhaps only in some lanes? but the thread logic should be
shared in all lanes". No lane was the cause. A thread closed and opened again with nothing new drew as before, so it was
never watched again. A message taller than the room it was read in could miss counting as shown. And a read mark the
board didn't take was lost: it posted by itself, older than the shared retries, and failed without a word. The owner:
"Why isn't it going through the same retry helper everything else uses?"

## Sending a read mark

A read mark goes through the board's shared retries
([A failed send retries by itself](2026-12-26-1045-a-failed-send-retries-by-itself-and-an-x-takes-it-back.md)), as a
source of its own on the page's one clock, kept over a reload as the outboxes are.

- **One entry** holds the newest mark of each task. A later mark joins it, so nothing piles up, and one that joins while
  a try is out goes after it.
- **It is quiet.** No red line, no X, no banner for a send still trying, and it says nothing of whether the board is in
  reach.
- **It holds nothing and waits for nothing.** It is no part of a task's sends going in turn, and while the board is out of
  reach it takes none of the one try the others share: it goes by its own times, and at once when the link is back.
- **A late one does no harm**: the board keeps the later mark
  ([Read marks live on the board](2026-11-05-0910-read-marks-live-on-the-board.md)).

## What is unread

`countsUnread` (`board/public/ui-enums.js`) decides for both the task's number and its thread:
[a fault line of the board's](2026-11-09-1200-the-board-writes-status-lines-and-only-the-orchestrator-writes-messages.md),
or a message of Claude's, an agent's answer or report, GitHub's or another board's. A builder's status line never counts,
its [denial](2026-12-07-0430-auto-mode-denials-show-red-on-the-card.md) included: the run's row shows that red.

Everything counted has to be something the owner can read. A run's row stands for the lines folded into it: it is unread
while one of them is, the row of a run still going too, and reading it reads up to its newest line. A Run card waiting
above Show more is watched like any other line.

## Shown in full

A line [shows in full](2026-12-09-0830-a-thread-line-reads-once-it-has-shown-fully-on-screen.md) once it fills the room
it is read in, the board's column on a desktop and the screen on a phone, short at most by the 1% of its height that
visibility is told in.
