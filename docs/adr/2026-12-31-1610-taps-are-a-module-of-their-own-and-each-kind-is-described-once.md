# Taps are a module of their own, and each kind is described once

lovek4d/kickflip#2259. What an owner's tap does was written inside the board server's request handler, so a command in a
Linear comment had to be handed the server's own internals to do the same, and that a send is recorded once could only
be tested through a running server. What a kind of tap is was spread over tables on the page and the server: its button's
words, its thread line's, its icon, its part, what undoes it, whether a text box goes with it. A kind missing from one of
them read "Marked as staged" and nothing said so. Extends
[A pure tap plan decides what an owner tap does](2026-11-17-2330-a-pure-tap-plan-decides-what-an-owner-tap-does.md) and
[The page reads its requests from one table](2026-12-02-2200-the-page-reads-its-requests-from-one-table.md).

Amended by [What you change goes straight into the device's copy](2026-12-31-2130-what-you-change-goes-straight-into-the-devices-copy.md):
a description also says whether the newest, the first or each of a kind counts, and one the task has already had is
answered as done before the card's refusals are asked.

## Decision

- **`board/taps.mjs` takes every tap.** `take(kind, body, {owner, refusal})` holds the send, asks each refusal in one
  order, runs the tap's plan and answers what was recorded. The request handler and the Linear commands both call it, and
  what it needs of the server, such as starting a land, is handed to it once. A refusal is thrown with its status.
- **The refusals have one order:** taken back, already recorded (which answers, and refuses nothing), a past page's
  button, a skill there is none of, older than the last change (which changes nothing, and refuses nothing), a copied
  board, the caller's own, then the card's. `board/taps.test.mjs` holds the order over a board's files, with no server.
- **`TAPS` in `board/public/ui-requests.js` describes each kind once,** as a function of the tap's data: its name, its
  line, what it says when refused, its part, what it draws, what undoes it and what it needs. The page and the server
  both read it, by `describeTap`.
- **`LINES` in `board/public/ui-icon-text.js` holds each command's line once:** its words, tone and icon. A tap names
  its line by the command, so its words while sending are the board's own.
- **A kind with no description is an error.** The page throws as it is about to send one, and a test fails for any kind
  the board takes that has none. One already in a page's outbox, left by another version of the page, draws as a plain
  message until the board answers it, since an error there would stop the whole page.

What each kind draws on its card stays in `ui-snapshot.js`, by the act or mark its description names, and what a tap does
stays in `tapPlan`: each has one reader, and a description names it.

An Unblock on a copied board is recorded and starts nothing. It had failed after writing, on an effect the server didn't
run there.

A Linear command that meets a file that can't be read fails, so the hub tries it again. It had answered the comment as
though the task had refused it.

## Considered

- **Keeping the page's tables and testing them against each other.** The test would be one more list of the kinds, and a
  new kind would still be written in each.
- **`LINES` beside `TAPS`.** `ui.js` draws a line's icon and loads in places that have no taps, so the lines are with the
  icons.
