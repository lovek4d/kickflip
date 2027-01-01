# A prototype's kit draws none of kickflip's screens

lovek4d/kickflip#2245. Amends the Kit rule in [rules for threads, questions and prototypes](2026-12-25-1609-rules-for-threads-questions-and-prototypes.md) and which pages take the scripts in [the prototype pages take the app's file list](2026-12-23-0201-the-prototype-pages-take-the-apps-file-list.md).

Every board's prototypes get the same kit, and half of it drew kickflip's own screens: `kit.sidebar`, `kit.hub`, `kit.cards`, `kit.sheet`, and `kit.fake` for their made-up data. They were hand-written copies, and went stale: the made-up usage had no tone once the hub gave each window one, so its bars drew striped, as with no reading. Other boards' prototypes used none of them and came out as rich without.

## Decision

- **The kit has only what any board needs:** `toast`, `on` and `esc`, beside the option loader, the phone fit and the switching.
- **No file of screens replaces what went, and nothing says whether to copy.** An option of kickflip's calls the real renderers or copies their markup, as its agent finds best. The brief says to build from the repo's existing components and by what its AGENTS.md or CLAUDE.md says of prototypes, and names none of kickflip's.
- **A stage loads the board page's scripts only when asked.** `prototype add --board-scripts` stores `scripts: "board"` on the record, and the stage then has `BoardUI`, `HubUI` and every real renderer. Any other new record stores `scripts: "none"`. The board's stylesheets come with them, and a stage without either is plain ([a new prototype starts as a plain page](2026-12-31-1840-a-new-prototype-starts-as-a-plain-page.md)).
- **Prototypes recorded before go on drawing.** A record with no `scripts` field is one, and its stage loads the board's scripts and `board/public/prototype-kit-old.js`, the old helpers and their styles, frozen. The device's kept copy of a prototype goes by the same field. The viewer around the stage is the board's own page and loads the scripts always.

## Considered

- **A file of kickflip's screens that an option imports.** The same copies, going stale in another place.
- **Working out which board is kickflip's.** A rule about one board in code every board runs. The agent drawing the option knows whether it calls the renderers.
- **The option adding the scripts itself.** It would need the app's list in order, and a kept prototype, whose stage has no address, could not load them with the network off.
- **Reading the option's source for `BoardUI`.** That decides from free text what a stored field can say.
