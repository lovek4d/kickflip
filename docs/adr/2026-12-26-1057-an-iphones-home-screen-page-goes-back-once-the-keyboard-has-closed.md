# An iPhone's Home Screen page goes back once the keyboard has closed

Amends [a sheet fits above the keyboard, and only a pull from its top closes it](2026-12-25-1047-a-sheet-fits-above-the-keyboard-and-only-a-pull-from-its-top-closes-it.md), [the phone's search bar hides while another box is typed in](2026-12-26-0027-the-phones-search-bar-hides-while-another-box-is-typed-in.md). A workaround, to be removed once iOS is fixed ([WebKit bug 297779](https://bugs.webkit.org/show_bug.cgi?id=297779)).

In a Home Screen app on iOS 26.0, closing the keyboard leaves the visual viewport 68pt short of the screen (744 of 812), and, if the view had slid, 68pt down the page until the app is killed. A sheet's close button went off the screen. A bare page with one text box does the same, so the fault is iOS's. Safari only slides for a moment. No later iOS was tried.

## Decision

- **The page goes back by as far as iOS slid it** (`board/public/shell.js`), in the Home Screen app only, when the keyboard closes with the view still slid. The slide is how far the page moved from where it last stood with no keyboard up, read as the view's offset changes. It counts the page iOS scrolls under a view that can slide no further (a box at the very foot of a sheet), and leaves out what else scrolls the page while typing, such as the room made for the Still trying banner.
- **Once the owner's finger moves with the keyboard up, the slide stays as it was**, so their own scroll is not undone. A turn of the phone forgets the place; a close with none to go back to only clears the slide that is left.
- **The view's height tells whether a keyboard is up**, never the focus: a box in a prototype's frame gives the page no focus event. One rule says it, `BoardUI.keyboardUp`: over 100pt of the page is out of view and the page isn't pinch zoomed. The board's hold on a task through a closing keyboard (`app-core.js`) reads the same.
- **With no text box typed in, nothing covers the page.** A sheet lifts its content only while one is, looking into frames, and a frame it can't read into counts as one (`BoardUI.typingIn`).
- **What is sized by the view takes the page's height** in a Home Screen app with no keyboard up and nothing typed in (`BoardUI.viewHeight`): a popup and the prototype's pill would otherwise stop 68pt short until the app restarts.
- **While the search's own field has focus, the phone's bottom bar hides and the search bar sits on the keyboard**, the + coming down with it (`page.css`). At the end of the page iOS slides the view up by the whole keyboard, and the bar stood on the bottom bar, 83pt above it.

## To remove it

Take out `goBackAfterKeyboard` in `shell.js`, `viewHeight` and `typingIn` in `ui.js` and their callers. The search field's CSS and the one keyboard threshold are not part of the workaround.

## Considered

- **Scrolling to the place the page was in before the keyboard.** It undoes a scroll of the owner's made while typing, and the room made for the Still trying banner.
- **Going back by the view's offset alone.** Replayed over the events a simulated iPhone fired, it fell 111pt short where iOS had scrolled the page as well.
- **`scrollBy` of what is left of the slide.** It clears the slide but leaves the page behind a sheet moved: iOS has by then scrolled the layout under it.
- **`scrollTo(0, scrollY)`, or a scroll by a point and back.** Neither did anything.
- **Asking whether a text box has focus before going back.** A box in a frame reads as the frame, so the page scrolled mid typing.
