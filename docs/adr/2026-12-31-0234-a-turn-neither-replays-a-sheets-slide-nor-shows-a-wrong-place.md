# A turn neither replays a sheet's slide nor shows a wrong place

lovek4d/kickflip#2247. Amends [a turned phone keeps the line being read](2026-12-26-1130-a-turned-phone-keeps-the-line-being-read.md), [a sheet fits above the keyboard](2026-12-25-1047-a-sheet-fits-above-the-keyboard-and-only-a-pull-from-its-top-closes-it.md) and [a sheet's height follows rotation from CSS](2026-11-22-2330-a-sheets-height-follows-rotation-from-css.md).

## Context

The owner: "Rotating to landscape and back while a question page is open is extremely janky". On a simulated iPhone:

- A phone 900px or wider on its side slid the open sheet in again at each turn: the stylesheet names a sheet's slide by the width, and a slide named anew plays again.
- A sheet took its new width 25 to 60 ms after the `resize`. The place was put back against the old width, so the wrong lines showed until the next timer.
- On its side with the keyboard up, the header, the Resolved band and the Send pill left no room to see the note being typed. Safari leaves a view under 100px there.
- Turned back upright, a sheet sized by a height from `100dvh` was not drawn for 150 to 200 ms, in every run. Sized from its top and bottom edges it was drawn throughout, in every run. Why is not known. Only Safari was tried, not the Home Screen app.

## Decision

- **A sheet slides in only as it opens.** `openSheet` adds `.opening`, which the stylesheet's slide goes by, and it drops as the slide ends. A sheet brought back to the top of the stack slides no more than it did.
- **A scrolled box a turn holds goes back at each size change** of the box or of what it holds (`ResizeObserver`, `ui-turn.js`), before that is drawn, besides the timers.
- **A box being typed in is not held.** A turn leaves its scroller to the keyboard's fit (`ui-sheet.js`), which keeps the box typed in in view: putting the line read back would scroll the box out of it.
- **Below 900px a standard sheet is sized from its top and bottom edges**, not by a height.
- **A short view has no room for what floats over a list.** With a keyboard up and under 300px of view, a sheet is `.short`, and the questions sheet hides its header, Send pill and Resolved band until the keyboard goes.

## Consequences

- With the phone on its side and typing, there is no Send button and no ✕: they come back as the keyboard goes.
- No test sees a sheet go undrawn: a headless Chrome draws it either way, so only a phone or a simulator shows it.
