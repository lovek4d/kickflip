# Every icon before words sits on the middle of its line's small letters

Status: accepted (lovek4d/kickflip#2189). Amends [a dot sits on the middle of its line's small letters](2026-12-24-1236-a-dot-sits-on-the-middle-of-its-lines-small-letters.md): its rule is every icon's, and drawn thread marks are rounded too.

The owner: "Audit the other icons leading text to make sure everything rounds up pixels to avoid icons sitting low, noticed on staging status line". The dots' rounding had left drawn icons on `vertical-align: middle`, 3.16px up on 12px text, painted 3 or 4px by where the line fell.

## Decision

- **One rule on the icon's own box**, a thread line's `.mark` and the helper's `.it-i` alike (`board/public/sidebar.css`): the box is twice `round(up, .5ex, 1px)` tall on the words' baseline, what it draws is centred on it, and `.it` aligns its items on their baseline. A drawing stays in the flow, so its own size is its width: it stands on the box's bottom and is shifted down by half its height less the middle's. No rule per surface, and a new shape or line kind has it.
- **An icon alone in its button keeps its size**: it has no words to stand beside.
- **An icon a button or a row centres by flex stays centred**, such as a menu's items, Copy and a banner. Measured, one of an even height is painted no lower than a dot, mostly up to a pixel higher, so moving it onto the rule would lower it.
- **An icon's height is even**, so its edges fall on whole pixels wherever its middle does.
- **A browser with no `round()`** keeps what it had.

`board/dot-center.test.mjs` draws every shape the helper has, and reads the painted pixels of a drawing's box as it does a dot's circle.

## Considered

- **The flex-centred icons onto the baseline rule too.** A button centres its row, so each would need its icon and word wrapped in one box, to move it down.

## Consequences

A banner that centres its icon on words that wrap still paints it by where the row falls: the fault line's on 12px text is 3 or 4px up.
