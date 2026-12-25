# A sidebar over the page closes the open popup

Owner (12/24): "The sidebar should cover the board menu when opened, right now the board menu floats over the sidebar."

A popup is a manual popover in the browser's top layer
([Every popup opens through one seam](2026-11-18-0300-every-popup-opens-through-one-seam.md)), so no z-index lets the
sidebar draw over it. A tap outside closes a popup, but the header's logo sits inside the board menu's anchor, and a
swipe or switch mode is no tap.

## Decision

`Popup.cover()` closes whichever popup is open and calls its `onClose`, so its owner doesn't draw it open again.
`sidebar.js` calls it where the sidebar covers the page: the drawer opening, and switch mode showing a collapsed rail
over the page.

The sidebar stays out of the top layer: in it, the sidebar would draw above the sheets that open over it.

## The rail beside the page

Owner (12/25): "opening the sidebar on desktop should also slide the menu to follow the board name, currently gets left
behind."

From 900px a rail that comes back, collapses or is dragged wider moves the page beside it and covers nothing, so a
popup of the page stays open and follows its anchor:

- `popup.js` places the popup again on each change of the body's box, which a `ResizeObserver` hears on every frame of
  a slide, and once where reduced motion moves the page at once. It holds none of the sidebar's timing.
- The page's logo, the rail's own logo and its drag edge are taps outside the popup that only move the page.
  `sidebar.js` names them with `Popup.keep`, so they leave it open.
