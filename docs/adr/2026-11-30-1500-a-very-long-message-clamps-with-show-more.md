---
status: accepted
---

# A very long message clamps with Show more

A New strip row's message clamps at 8 rendered lines and a thread message at 16, with Show more under it, which
expands it in place and reads Show less after. The owner chose both cutoffs.

The clamp is CSS (`-webkit-line-clamp`, its count in the markup), so it holds at any width. Whether the text overflows
is only known once drawn, so `setHTML` runs `fitClamps` after each repaint: it shows the button only where the text
overflows, and keeps a clamp the reader expanded open, found by its text, since a repaint patches the markup back.
A ResizeObserver on each clamp's text fits it again when it changes size, so a thread drawn while its sheet is hidden gets its Show more once shown, and a window resize refits.
