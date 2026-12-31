# A frame shows once its page has loaded

## Context

The owner saw flashes of light mode. iOS paints a frame solid white until its page arrives, in dark mode too, whatever ground the frame has and whatever colour scheme the page inside names. On an iOS 26 simulator a page held back 3 seconds left its frame white for 3 seconds; with the frame at `opacity: 0` until `load`, none was seen. The app's own first paint did not flash there. Headless Chrome keeps a loading frame dark, so no Chrome test sees it.

## Decision

A frame is made unseen and shows on its page's `load`, over the ground behind it, which is the theme's own, so light mode sees no black. `BoardUI.showOnLoad` (`board/public/ui-frames.js`) does it for every frame the app makes. A frame with no `src` loads `about:blank` first, which shows nothing. Once shown it stays so: a frame moving on keeps the old page up until the new one paints. The reader sheet says it is loading while the wait lasts.

Each page also starts dark unless the device says light: `<meta name="color-scheme" content="dark light">` and a ground on `html`, both ahead of any stylesheet. The page templates, visuals' and a new site's, take the meta tag, which keeps a page that links no stylesheet of the board's from being white in dark mode.

## Consequences

`load` waits for a page's pictures, so a heavy page shows its sheet empty a little longer, and a page that never loads stays unseen. A new frame calls `showOnLoad`.

A Home Screen app's launch is painted by iOS before any page: this changes nothing about it.
