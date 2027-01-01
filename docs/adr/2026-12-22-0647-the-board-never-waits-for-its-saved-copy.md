# The board never waits for its saved copy

Status: accepted, 2026-12-22 (#1842)

Amends [The board syncs by change number](2026-11-05-1819-the-board-syncs-by-change-number.md) on the order of the first
paint and the first load, [A board out of reach keeps its copy, undimmed, or shows a landing](2026-11-06-0135-a-board-out-of-reach-keeps-its-copy-or-shows-a-landing.md)
on when the landing shows, and [The hub page paints its last answer at once](2026-11-17-1700-the-hub-page-paints-its-last-answer-at-once.md)
on the live answer waiting for the copy.

Extended by [What you change goes straight into the device's copy](2026-12-31-2130-what-you-change-goes-straight-into-the-devices-copy.md)
to what the owner changed, which is in the same database. Nothing drawn waits for that either, but a change has to be
kept somewhere, so after 2 seconds with no database it goes to localStorage.

## Context

A board read its saved copy, then loaded the live board. Opening the browser's database can fire no event at all, neither
success nor error, and the page then stayed on "Loading board…" for good, though `app.html` had already fetched the board.
It was seen in a headless Chrome test that clears the storage of a page that may still be saving to it, never on a device.
That the clearing causes it is likely, not proven.

## Decision

- **The copy and the live board are asked for together**, and neither waits for the other. The first request names the
  copy's number from localStorage (`copyVersion`), whether `app.html` or the board view makes it. The copy paints if it
  comes before a board has landed, and is dropped after.
- **A patch that comes before its copy asks for the whole board too.** A patch draws nothing alone. Whichever comes first
  is drawn: the whole board, or the copy with the patch on it, which aborts the whole board's request.
- **The first request sends no `If-None-Match`.** Its number is localStorage's word for the copy, not a board on screen, so
  an unchanged board answers an empty patch, which applies only to a copy of that number.
- **A failed load shows what it knows.** The hub's word that the board is down shows its landing at once, and a copy that
  comes later, of any shape, takes the landing's place.
- **The side pages follow.** The hub page and its settings draw the live answer without the copy, and a copy that comes
  later paints only if the hub stamped it higher. Out of reach, Board Settings waits for its copy and for the restart
  together, and a task's notes show the landing until their copy comes.
- **No time limit.** Nothing gives up on the copy after a while.

## Consequences

- An ordinary open downloads what it did. When the network answers before the browser's storage does, a whole board is
  asked for, and aborted once the copy comes.
- A board that is down may show its landing for a moment before its copy.
- Saving a copy can hang the same way. The board view waits for no save.

## Considered

- A time limit on the copy: it only shortens the wait, and the right number differs by device.
- Fixing only the test: a board could still get stuck.
