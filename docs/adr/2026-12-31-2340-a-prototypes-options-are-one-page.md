# A prototype's options are one page

Status: accepted (owner, lovek4d/kickflip#2282)

Amends [a prototype shows the product, and picking is a layer on top](2026-12-22-1902-a-prototype-shows-the-product-and-picking-is-a-layer-on-top.md), [the board serves every prototype from one template](2026-11-01-1448-the-board-serves-every-prototype-from-one-template.md) (a file per option) and [rules for threads, questions and prototypes](2026-12-25-1609-rules-for-threads-questions-and-prototypes.md) (Kit).

## Context

Each option of a prototype was a file of its own, drawn from nothing on every switch, and only the scroll was kept. So the owner couldn't open a sheet or type something and then see how another option handles it. Each file also held the whole design again, so the parts that should match could drift apart.

## Decision

- **One file draws every option.** A new record stores `design: 'design.js'`, the file under `public/prototypes/<topic>/`, for one option as for several, so there is one way to write a prototype.
- **It is drawn once and told which option shows.** `render(stage, kit)` runs once. `kit.onOption(fn)` calls `fn(key)` at once and at each switch, and the stage has `data-option`, so a difference that is only looks is a CSS rule.
- **A switch changes only what differs, in place.** Whatever is in both options is the same element, so typed text, focus, open sheets, picks, timers and scroll stay. A part whose structure differs is swapped alone, and draws from the state the page shares. A scrolled box in it scrolls where the one in its place was.
- **`prototype add` prints the format with the file's path**, so an agent on any board has it whatever its repo or skills say.
- **One agent draws all the options of a prototype**, as they share a file. Several prototypes still draw in parallel.
- **The render check also switches** through every option and back on one page, and refuses an error, an empty stage, or a text field in both options that loses what was typed.
- **A record with no `design` field draws from its option files as before.** None is rewritten.
- Closing a prototype and opening it again starts it afresh. There is no reset button.

## Considered

- **Carrying the state from one option's file to the next.** Each file would have to save and restore everything a page can hold, and focus and timers can't be.
- **Keeping every option's page alive and hiding all but one.** Each would keep its own state, not what was done in another.
