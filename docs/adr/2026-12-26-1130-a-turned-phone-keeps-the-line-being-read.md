# A turned phone keeps the line being read

lovek4d/kickflip#2109. Amends [one order says what the board holds, and the end of a search follows it](2026-12-26-0612-one-order-says-what-the-board-holds.md) and [the card a sheet was opened from stays in place behind it](2026-12-26-0300-the-card-a-sheet-was-opened-from-stays-in-place-behind-it.md).

## Context

The owner: "Rotating to landscape and back should retain the scroll position the same way as the board changing or reload".

An iPhone scrolls the page itself as it turns (iOS 26.0 simulator, iPhone 17 Pro and Pro Max). The board took that scroll for the owner's and anchored on the wrong place. From 900px on its side the lanes' column takes over the scrolling and starts at 0, so the board showed its top. An open sheet kept its scroll in pixels while its text wrapped anew, so its line moved. The page may scroll once more some 300 ms after, and no event marks the end of a turn.

What marks its start depends on how the board is open:

- **Safari** sends `orientationchange` with the old layout still there, then `resize` with the page already scrolled.
- **The app opened from the Home Screen** sends no `orientationchange`. Its first event is `resize`, the page already scrolled, and it can scroll and lay out the page anew up to 200 ms before that, still reporting the old width.

The first version took the place at `orientationchange`, so in the app it never ran, and the owner answered "Not working".

## Decision

- **The place is recorded all the time,** once scrolling and size have been still for 400 ms (`BoardUI.rest`), longer than the 200 ms the app moves the page ahead of its `resize`. It is never read from the screen at a turn.
- **A `resize` at another layout width is a turn,** in Safari, in the app and in a browser window on a computer. `orientationchange` isn't listened to. A height that changes at the same width, as for a keyboard or Safari's bars, is no turn and moves nothing.
- **The place is the first thing the board holds,** by its one order. One that starts above the screen is being read part way down, so the place is the line at the top of the screen in it (`BoardUI.readingLine`), found again by its text node, or by its place in its thread message once a repaint drew that anew. A task with only its last edge on screen has no line there and gives way to the next in the order. A board at its top stays at its top.
- **It is measured from the board's own screen top,** the column's below the header from 900px, the window's below that.
- **It is put back** at the `resize`, on each scroll and size change while the phone turns, and 50, 300, 900 and 1500 ms after, by setting the scroll to a position. A `scrollBy` landed twice on the column that had just begun to scroll, so the board makes none.
- **It lasts until the owner's next touch on the board,** and no other is recorded meanwhile, so turning straight back is exact. A press in a sheet over the board isn't one. After the last put-back a scroll with no touch ends it too: a tap on an iPhone's status bar scrolls the page and sends no touch.
- **What was further down than the turned screen is tall** sits at its foot, above the bottom bar and the keyboard, and goes back to its own place upright.
- **Every other scrolled box,** an open sheet's body or the sidebar's list, holds its line the same way (`ui-turn.js`), until the owner touches it. Only a box that scrolled is read, never the whole page. One at its end, such as a log being followed, stays at its end.
- **The image viewer** is placed in the page, so it follows the page's scroll as the open sidebar does.

## Consequences

- A turn within 400 ms of a scroll goes back to the place before that scroll.
- A check in Safari says nothing of the app: a change here is tried in the app opened from the Home Screen too.

## Considered

- Taking the cards on screen as the turn starts and returning to them as a reload does: a long open card's line moves as its text wraps anew, and sheets aren't covered.
- Ignoring only a scroll that comes with a new width: it held the narrow phone's closed cards, not the wide phone, a long card or a sheet.
- `orientationchange` where it is sent and the recorded place elsewhere: two paths, of which a check in Safari would try only one.
