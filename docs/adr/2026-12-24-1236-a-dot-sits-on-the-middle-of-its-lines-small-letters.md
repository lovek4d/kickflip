# A dot sits on the middle of its line's small letters

lovek4d/kickflip#1999. The owner: "Pulsing dot is not perfectly centered on the lines".

A dot alone stood 1px above the baseline, so its middle was 5px up at any text size, against small letters whose middle is about 3.5px up at 13px. It sat high, by more on smaller text.

## Decision

- **The centre is the small letters'**, half their height above the baseline, at any text size. `board/public/sidebar.css` sets it for every dot and spinner: the icon's box is `1ex` tall and its circle is absolutely placed, centred on that box.
- **In a line of text** the icon alone is `vertical-align: middle`, and so is a thread line's `.mark`.
- **In a flex row**, where `vertical-align` does nothing, the `.it` that holds a dot aligns its items on their baseline, so the box stands on the words' baseline.
- **Fixed in the shared rule**, not per place: the connections sheet's 1px nudge is gone.

Measured in Chrome by `board/dot-center.test.mjs`, within half a pixel on each surface a dot shows on, at phone and desktop widths and at 1x, 2x and 3x.

## Considered

- **`vertical-align: middle` alone.** It does nothing to a dot that is a flex item or sits beside a word in the `.it` box.
- **Centring on the capitals.** Most of a status line is small letters.

## Consequences

Thread marks that are drawings (a flag, an eye) are centred on the small letters too, so they sit a little lower than before.
