# A board-made scroll moves the pin itself

A card pinned by `land` or `pinCard` is held at its stored top by each repaint (`steady`) until the owner scrolls or presses. A scroll the board makes itself (a lane or review opened from the pane or a push, a thread jump, the top search match, a not-sent flag's resend) used to leave that pin alone and wait for its scroll event to take a new anchor. A repaint landing before that event, a live update or the page's down-check reload, scrolled the page back to the pinned card's old place and undid the scroll.

`B.scrollInto(el, options)` (board/public/app-core.js) now does these scrolls: it scrolls, drops the pin and takes the anchor at the new place at once. `land` already re-pins the card it lands on after its own scroll.

`board/topmost-anchor.test.mjs` covers it: a Bump pins a card, a lane jump and a repaint signal run in one task, and the jump's scroll stays.
