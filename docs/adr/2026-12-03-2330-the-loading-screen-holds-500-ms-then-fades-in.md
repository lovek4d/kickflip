# The loading screen holds 500 ms, then fades in

Card #1366. Switching boards showed the [one loading screen](2026-11-17-0017-one-loading-screen-until-the-board-first-paints.md) for a moment before the board painted, which the owner found jarring.

- **Held back 500 ms.** From mount the root carries `loading`, which covers the lanes and the pane as before; the screen itself shows only with `loading-shown`, added 500 ms later. A paint inside that hold cancels it, so a quick switch shows no loading view. The header stays throughout.
- **Then a 600 ms fade.** Under reduced motion it appears at once, after the same hold. The 5 s slow-host line still counts from mount.
- **State, not a CSS delay.** The hold is the view's own timer (`B.later`) setting a class, so a test drives it with the fake page's timers and waits on no real time ([the main suite holds no new timer waits](2026-11-13-2130-the-main-suite-holds-no-new-timer-waits.md)).
- **The pane's landing has no hint line.** "Open a card to see it here" is gone, loaded or not, superseding that part of [one board filter replaces Waiting on you](2026-11-17-2000-one-board-filter-replaces-waiting-on-you.md).
- **Considered:** drawing the loading view as a skeleton of the board's frame, with empty lanes and pane placeholders; the owner kept the screen as it is, with the fade. A fade over 2 s from the start.
