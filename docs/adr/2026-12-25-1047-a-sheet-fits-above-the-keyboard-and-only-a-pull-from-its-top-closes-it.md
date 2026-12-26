---
status: accepted
---

# A sheet fits above the keyboard, and only a pull from its top closes it

Amended by [an iPhone's Home Screen page goes back once the keyboard has closed](2026-12-26-1057-an-iphones-home-screen-page-goes-back-once-the-keyboard-has-closed.md): `--kb` lifts a sheet's content only while a text box is typed in.

Owner (12/24): "When I'm swiping down on a modal and the keyboard is up and so the modal is shifted up a bunch, it feels
like it's shifted way too high. … it's very easy to accidentally swipe the modal away by trying to scroll down to view
the top of the modal. I'm wondering if we can resize the modal instead of pushing it upward like that."

A phone sheet kept its full height under the keyboard and padded its foot by the part covered. An iPhone slides the view
down the page to show a tapped field, which took the sheet's head off the top of the screen, and a pull to see it again
closed the sheet.

## The sheet is the part of the screen in view

Below 900px, while the keyboard is up, the sheet's fit (`board/public/ui-sheet.js`) puts `.resized` on the sheet with the
view's `offsetTop` and `height` as `--view-top` and `--view-height`, and `--kb` reads 0. The rules in `sheets.css` stand
the sheet on the keyboard, at most the view's height less the usual gap, and it follows the view as the phone slides it.

- A full height sheet takes all of that; a short one keeps its own height.
- Its head and its buttons stay in view and the middle scrolls: a plain sheet's head sticks to the top of its form.
- The keyboard is up when over 100px of the layout viewport is covered and the page isn't pinch-zoomed. A hardware
  keyboard's bar is shorter, and the sheet stays as it was with `--kb` lifting its content.
- The box being typed in is brought into view when it takes the focus or the view's height changes, never as the owner
  scrolls elsewhere.
- From 900px nothing changes: a sheet there is the pane, a centred modal or a floating card.
- No height is remembered, as [a sheet's height follows rotation from CSS](2026-11-22-2330-a-sheets-height-follows-rotation-from-css.md)
  decided; this amends its "`fitSheet` measures one value".
- Every sheet is fitted as it opens: [a sheet is fitted above the keyboard because it opened](2026-12-25-1257-a-sheet-is-fitted-above-the-keyboard-because-it-opened.md).

## One swipe rule, keyboard up or down

The prototype let only the head start a swipe while resized. The owner asked for the pull to work there too, then for
every sheet to follow one rule: "scrolling to the top should not dismiss if started from lower, need to swipe down after
reaching the top of the scroll to dismiss".

- `swipeMayStart` (`board/public/ui-sheet.js`) decides once, as the finger lands. With every scroller between the finger
  and the sheet at its top, the pull drags the sheet. A pull that starts lower only scrolls and stops at the top; closing
  takes a new pull.
- The head always drags, a stuck one over a scrolled form included.
- While the slid view hides the sheet's top, a pull doesn't close it. [Where the view starts is read in client rects'
  measure](2026-12-25-1438-where-the-view-starts-is-read-in-client-rects-measure.md).
- A pull that starts on a text box never drags.

This supersedes [a drag that starts mid-scroll takes over at the top](2026-11-18-1500-a-drag-that-starts-mid-scroll-takes-over-at-the-top.md).

`interactive-widget=resizes-content` would have the phone shrink the page itself. It isn't tried here.

`board/sheet-keyboard.test.mjs` drives real touches in Chrome over a stand-in `visualViewport`. How an iPhone reports
its keyboard was seen only on the prototype, on the owner's phone.
