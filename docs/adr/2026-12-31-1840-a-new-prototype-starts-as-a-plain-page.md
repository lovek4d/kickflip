# A new prototype starts as a plain page

lovek4d/kickflip#2297. Amends [a prototype's kit draws none of kickflip's screens](2026-12-31-1030-a-prototypes-kit-draws-none-of-kickflips-screens.md), which kept the board's stylesheets on every stage, and [a prototype stage shows what the board hides by width](2026-11-12-0300-a-prototype-stage-shows-what-the-board-hides-by-width.md).

Every prototype's stage loaded the board's stylesheets, on every board. Their plain names met another app's own: the board's `.row` laid out a powerlifter-ios row as a flex line and moved what was under it beside it. The render check refused a page that hides its sidebar on a phone, a rule made for boxes the board's own styles hide.

## Decision

- **A new stage has nothing of kickflip's look,** its colors included: none of the board's stylesheets, no ground, type or spacing. The design brings its own. What the stage keeps is what makes it work: the sandbox, the option switching, the phone fit, fields no smaller than the text around them on a phone (iOS zooms in on a small one) unless the design sizes them, the demo's safe areas and a toast drawn in the page's own two system colors.
- **`prototype add --board-scripts` gives the stage the board's stylesheets and scripts together.** Kickflip's own prototypes use it. `prototype add` prints which of the two a stage is.
- **The stage's template marks the parts only the board's look needs,** and a plain stage is served without them. The device's kept copy of a prototype does the same.
- **Prototypes recorded before draw as they did.** One recorded with `scripts: "none"` gets `styles: "board"`, stored once by the `prototype-styles` migration. One with no `scripts` field has the board's stylesheets, its scripts and the old kit, as before.
- **The hidden-at-one-width check runs only on a stage with the board's look.** On a plain one, only the design's own rules can hide a box.
- **The prototype's brief says the owner can try its behaviour,** not how to simulate it.
- **The viewer around the stage stays kickflip's own page.** The ground behind its frame is the browser's, since a design that paints none shows what is behind it.

## Considered

- **Keeping only the palette, `colors.css`.** The owner: "Don't even give palette." An existing app's prototype takes its colors from that app.
- **Scoping the board's rules away from a design's own names.** The two would still share every element rule, such as `button` and `a`.
