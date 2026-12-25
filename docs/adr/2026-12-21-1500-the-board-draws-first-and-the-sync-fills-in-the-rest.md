# The board draws first, and the sync fills in the rest

Status: accepted, 2026-12-21 (#1798)

Amended by [One table says what a device keeps](2026-12-25-1050-one-table-says-what-a-device-keeps.md): a thing the table
keeps for active tasks alone loads when a Done task's is opened.

Amends [Threads ride the board's sync](2026-11-14-1340-threads-ride-the-boards-sync.md) and
[Notes ride the board's sync](2026-11-15-1200-notes-ride-the-boards-sync.md) on how a whole board's threads and notes
load, [The shell keeps every sidebar board's saved copy fresh](2026-11-15-1800-the-shell-keeps-every-sidebar-boards-saved-copy-fresh.md)
on when, and [The app loads one script and one stylesheet](2026-12-21-1150-the-app-loads-one-script-and-one-stylesheet.md)
on how many scripts there are.

## Context

A first visit loaded everything at once: the board, a request for each card's thread, every card's notes, the other
sidebar boards with a request for each of their threads, and the scripts of pages not on screen. The board on screen
shared the connection with all of it. Loading things as they are opened would be lighter, but the owner reads the board
where the signal drops: "the intention is to have the first load prepare the device to lose signal".

## Decision

- **Nothing loads on open.** Whatever the page can show reaches the device without a tap. Only the order changes: what
  draws the board comes first, and the sync brings the rest right after.
- **The first board is lighter.** `GET /api/board?first=1` leaves out each question's context and options. Only the page
  asks for it, when it has no board to patch; every other reader gets questions whole, and so does a patch.
- **Two answers bring the rest**, one after the other: `GET /api/sync?cards=open`, the open cards' threads and notes and
  every question's context and options, then `?cards=done`, the Done cards'. Each is taken whole or not at all.
- **A copy says what it still owes** (`owes`), so a page closed between the answers asks for the missing ones on its next
  visit, though the board hasn't changed. A failed answer stays owed until the next load.
- **A patch that crosses an answer wins**, card by card. An answer asked for before a whole board landed is dropped and
  asked for again, since it may be older than that board.
- **A question opened in between reads "Loading…"** and can't be sent until its options are here.
- **Then the other boards.** The shell syncs them, and the hub page's answers, once the board on screen has all of its
  own. A sync of a whole board takes the same two answers.
- **Settings and the hub page have their own script**, `bundle-late.js`: the files `app.html` marks `data-late`. The shell
  loads it once the first view shows, or at once for a visit or a tap that needs it. The service worker registers at the
  same point, as installing it fetches every file the shell names.
- **Fields no page reads stay on the server**: a card's `agents` and `storedLaneAt`. The board's `itemFiles` had no reader
  at all and is gone.

## Measured

A first visit to a copy of the hub board, 285 cards with 80 open, on 2026-12-21. Sizes are JSON or minified text, then
compressed: gzip for the answers, brotli for the scripts.

| | before | after |
|---|---|---|
| requests for the board, threads and notes | 287 | 3 |
| the board, before the first draw | 813 KB, 125 KB | 659 KB, 80 KB |
| scripts before the first draw | 588 KB, 150 KB | 459 KB, 122 KB |
| open cards' answer | | 1158 KB, 295 KB |
| Done cards' answer | | 3139 KB, 629 KB |

What reaches the device in all is about the same: the gain is what comes before the first draw, and the requests.

## Consequences

- `GET /api/notes?all=1` is gone. A page from before this change that loads a whole board gets no notes from it, and
  opens each card's notes by itself until it reloads.
- The saved data's shape is unchanged, so saved copies stay: one from before reads as owing nothing, or, where it lacks a
  card's thread, that card's part.

## Considered

- One answer for everything: fewer requests, but on a slow link the open cards would wait for the Done ones, the larger
  part, and a drop halfway would lose both.
- Settings scripts loaded on the first tap: it fails with no signal.
