# A dot sits on the middle of its line's small letters

lovek4d/kickflip#1999. The owner: "Pulsing dot is not perfectly centered on the lines".

Amended by [every icon before words sits on the middle of its line's small letters](2026-12-30-1925-every-icon-before-words-sits-on-the-middle-of-its-lines-small-letters.md): drawn icons take this rule too.

A dot alone stood 1px above the baseline, so its middle was 5px up at any text size, against small letters whose middle is about 3.5px up at 13px. It sat high, by more on smaller text.

## Decision

- **The centre is the small letters'**, half their height above the baseline, **rounded up to a whole pixel**, at any text size. `board/public/sidebar.css` sets it for every dot and spinner: the icon's box is twice `round(up, .5ex, 1px)` tall and its circle is absolutely placed, centred on that box.
- **The box stands on the words' baseline.** In a line of text the icon alone is `vertical-align: baseline`, and so is a thread line's `.mark` that holds a dot; in a flex row, where `vertical-align` does nothing, the `.it` that holds a dot aligns its items on their baseline.
- **Fixed in the shared rule**, not per place. The New board sheet's and the Add menu's spinners sit on their words, not their row.
- **A browser with no `round()`** keeps the box as tall as the small letters.

## Why a whole pixel

lovek4d/kickflip#2069. The owner: "dot is still not centered". Half the small letters' height is a fraction of a pixel (2.9px on 11px text), and the browser snaps the dot and the words to pixels separately, so by where the line fell on the page the dot was painted up to a whole pixel low. A whole number of pixels above the baseline snaps with the words. The owner: "what if we keep it worked out but round up?" On 11, 12, 13 and 14px text the middle goes from 2.9, 3.2, 3.4 and 3.7px to 3, 4, 4 and 4.

`board/dot-center.test.mjs` measures, in Chrome, each surface a dot shows on at phone and desktop widths and at 1x, 2x and 3x, and reads the painted pixels of a screenshot with each line at offsets 0.1px apart. A measurement of the layout alone passed while the paint was off.

## Considered

- **`vertical-align: middle` alone.** It does nothing to a dot that is a flex item or sits beside a word in the `.it` box, and its fraction of a pixel is what snaps apart.
- **Centring on the capitals.** Most of a status line is small letters.
- **Halfway between the small letters' middle and the capitals'.** Rounding up lands on the same pixel at the board's text sizes, with a simpler rule.

## Consequences

Thread marks that are drawings (a flag, an eye) are centred on the small letters too, so they sit a little lower than before. They are not rounded.
