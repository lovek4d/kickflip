# A touch hold ends by where the finger is, and on a move down as far as a sheet's drag

The press and hold (docs/adr/2026-12-02-0436-one-press-and-hold-module.md) ended on `pointerup`, `pointercancel` and `pointerout`. In headless Chrome with emulated touch, sliding the finger off a held button, sideways or up, ran the action anyway, and so did a swipe down from the button, which dragged the sheet under it as the hold ran. Neither sent `pointerout` or `pointercancel` before the action ran: a touch is captured by the element it lands on, and the held buttons are `touch-action: none`, so the browser never takes the touch for a scroll.

- **Leaving is read from `pointermove`.** For a touch or pen hold, `hold.js` ends it when the holding pointer's point is outside the button's rectangle. A mouse keeps `pointerout`.
- **A swipe is a move down of 8px.** That is where the sheet's drag starts (`ui.js` `SWIPE.slop`), so a press the sheet follows never also runs the button, even with the finger still inside it. A smaller drift, or one sideways or up inside the button, keeps the hold.
- **It ends like a let-go.** The use's words toast ("Hold to run"), and moving back never restarts it: the next press does.
- **`hold.js` reads the finger, not the sheet.** The sheet's drag sends nothing to the module, which also holds buttons outside any sheet. The slop is written in both files.
