# A save never waits for its copy's write

Status: accepted, 2026-12-22 (lovek4d/kickflip#1852)

Amends [The hub page shows the newest answer by the hub's stamp](2026-12-18-1810-the-hub-page-shows-the-newest-answer-by-the-hubs-stamp.md)
on when a save's control rests.

## Context

A save on the hub page or in Hub settings kept its control's spinner until its answer was drawn and written to the copy in
the browser's storage. The browser may answer such a write with no event at all
([The board never waits for its saved copy](2026-12-22-0647-the-board-never-waits-for-its-saved-copy.md)). The setting was
then saved, but the button spun for good and the page stopped reading on the hub's signals. It was found in the code, not
seen on a device.

## Decision

The save's answer is drawn and its control rests without waiting for the copy's write. The write goes on beside it, and
one that fails or never answers changes nothing on screen.

The write's order needs no wait: `pageCopy.saveAnswer` compares stamps and writes in one transaction, so of two saves
close together the copy keeps the higher stamp whichever write runs last.

## Consequences

- A page left the moment its spinner ends may not have written the copy yet, so the next visit can paint the older answer
  until the live one comes.
