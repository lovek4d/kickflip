# A send still trying after 15 seconds is named in a banner over the board

lovek4d/kickflip#2132. The owner (12/24): "we can throw up a banner at the top of the board for anything that has been
retrying for longer than 15 seconds and still not gone through". The take is `send-late` A: the banner alone, no toast.

## What shows

- **A send with a failed try, 15 seconds past its tap.** A slow one with none raises nothing. A take-back is a tap of its
  own, so it counts from its X. Every send from the board's outboxes counts: taps, messages, New tasks, answers, scripts.
- **A red "Still trying" banner,** a row for each, oldest first: what it is, its task, and since when. Every row shows in
  full; past the screen's height it scrolls inside itself. A tap anywhere opens the oldest: its task, the questions it
  answers or its New task's row. It has no close button and goes by itself.
- **Out of reach,** the rows give way to one line, "Can’t reach the board · since <time>", the oldest send's time.
- **One speaker.** While the board has nothing to show but its down landing, the banner is hidden. Offline with a board
  on screen, the header time is red as before and the banner's line is the only words.

## Where it lies

It sticks over the top of the board's column, below the header from 900px, 16px down on a phone: clear of the point
iPhone Safari tests for a fixed header
([Nothing we open puts a fixed box at the top edge of a phone](2026-12-25-1652-nothing-we-open-puts-a-fixed-box-at-the-top-edge-of-a-phone.md)).
It takes no room of its own, and is above the pause banner and the fault lines.

## Nothing moves

Room as tall as the banner is made above the board and the scroll moved as far, as it comes, grows, shrinks or goes. The
room is given back only as far as it has been scrolled past, so at the board's top it stays until the owner scrolls down.
A board too short to scroll that far takes the difference below, which amends
[No room is added under the lanes](2026-12-24-1714-no-room-is-added-under-the-lanes.md) for as long as the banner's room
lasts. A link's landing leaves its task below the banner.
