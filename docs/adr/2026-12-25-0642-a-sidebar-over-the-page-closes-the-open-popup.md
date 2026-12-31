# A sidebar over the page closes the open popup

Owner (12/24): "The sidebar should cover the board menu when opened, right now the board menu floats over the sidebar."

A popup is a manual popover in the browser's top layer
([Every popup opens through one seam](2026-11-18-0300-every-popup-opens-through-one-seam.md)), so no z-index lets the
sidebar draw over it. A press outside closes a popup, but switch mode is no press.

## Decision

`Popup.cover()` closes whichever popup is open and calls its `onClose`, so its owner doesn't draw it open again.
`sidebar.js` calls it where the sidebar covers the page: the drawer opening, and switch mode showing a collapsed rail
over the page.

The sidebar stays out of the top layer: in it, the sidebar would draw above the sheets that open over it.

## The rail beside the page

Owner (12/25): "opening the sidebar on desktop should also slide the menu to follow the board name, currently gets left
behind."

From 900px a rail that comes back, collapses or is dragged wider moves the page beside it and covers nothing. A press
on the page's logo, the rail's own logo or its drag edge still closes a popup, as any press outside it does
([any press closes a menu](2026-12-30-1826-any-press-closes-a-menu-and-a-scroll-keeps-the-search-box.md), which ended the
exception `Popup.keep` named for them). A popup that stays open while the page moves follows its anchor: `popup.js`
places it again on each change of the body's box, which a `ResizeObserver` hears on every frame of a slide.
