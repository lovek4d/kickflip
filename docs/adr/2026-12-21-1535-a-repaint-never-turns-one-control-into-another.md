# A repaint never turns one control into another

A click on the board runs every listener on its container, and each reads what was tapped from the target's `data-` attributes. A listener that repaints its own container does so while the click is still being dispatched. `setHTML` matched unkeyed elements by tag and place, so the tapped button could take another button's attributes, and the listeners still to run acted on a control the owner never tapped. The board menu's ‹ Show row opened the Waits sheet that way.

`setHTML` now reuses an unkeyed element with `data-` attributes only for one among the same parent's new children with the same tag and the same `data-` attributes and values. Otherwise the old element leaves the page as it was, and the new one is drawn. No repaint needs a guard of its own.

- **Rows keep their element.** Such an element is matched by those attributes, not by its place, so a row added, dropped or changed leaves the rows and fields around it the same elements, with their focus and typed text.
- **A key still decides.** An element with a key (`keyOf`) stays by its key while its other `data-` attributes change: the key already says it is the same thing, and a New entry or a message holds state a new element would lose.
- **The path to a focused box is exempt.** Where the browser has no `moveBefore`, the ancestors of the box being typed in are still patched into their new place, lane included ([a repaint patches in place](2026-10-30-1122-a-repaint-patches-in-place-so-nothing-waits-while-you-type.md)); replacing them would close the iOS keyboard.
- **A script marks with a class.** A `data-` attribute a script adds to an element `setHTML` draws is not in the markup, so the element would be redrawn on each repaint. A clamp's overflow mark is the class `overflows`.

- **A listener looks around its target before it repaints.** A replaced control has left the page, so `closest` finds nothing above it any more. The card's "…" menu reads that a menu row was tapped before Linked repaints the menu.

A control whose own `data-` attribute changes on its tap, such as a bump going on or off, is a new element, so it no longer holds keyboard focus after the repaint.

Considered: emptying the container before each repaint made inside a click, as the board menu first did, which every such listener has to remember; and stopping the click at the listener that repaints, which depends on the order the listeners were added in.
