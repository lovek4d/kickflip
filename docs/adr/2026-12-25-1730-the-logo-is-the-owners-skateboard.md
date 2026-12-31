# The logo is the owner's skateboard

Status: accepted (owner, 12/25, lovek4d/kickflip#2077). Amended by [the logo's arrows show the state](2026-12-26-0700-the-logos-arrows-show-the-state.md): in the headers the drawing is inline and its arrows take the state's colour.

kickflip's logo is a skateboard deck seen from above, mid-flip, with four screws and two arrows turning around it. The owner supplied the drawing. It replaces the skating creature everywhere the app shows a logo: the headers and sidebar, the sign-in page, notifications, the browser tab and the Home Screen icon.

- **The old logo's colours.** The deck is #d97757, the creature's body orange. Its edge is #581b30, the old board's plum. The arrows are #f0ad54, the old wheels' yellower orange. The screws are #141413, the creature's eyes, with sharp edges. The app's own colours stay as they are ([Orange is the kickflip icon orange, and red is crimson](2026-12-09-0900-orange-is-the-kickflip-icon-orange-and-red-is-crimson.md)).
- **One SVG is the source.** `docs/logo/skateboard.svg` traces the owner's picture, and `docs/logo/draw.mjs` draws the app's PNGs from it.
- **The Home Screen icon sits on iOS gray,** #f2f2f7 (owner, 12/26, lovek4d/kickflip#2172), light mode's own background. It replaces a beige that felt off beside the new logo.
- **Edges are smooth, with no rim.** Each pixel averages 16 × 16 points of the drawing, each of them one shape's colour or the ground's. The first PNGs held only quarter blends, so the arrows' curves looked stepped (owner, 12/27). Drawing one smoothed shape over another was not used: it leaves a rim of the deck's dark edge where the two share an outline.
- **The old logo stays beside it.** The owner wanted it kept "in parallel with the new one for posterity and reference". `docs/logo/` holds both, its README says which is in use, and nothing in the app reads the old one.
- **A replaced logo gets a new address.** Browsers keep `/_hub/kickflip.png` for a day and a tab icon for longer, so each link to it, and the service worker's notification icon, carries the start of its file's SHA-1. `hub/logo.test.mjs` fails a link whose file changed. The Home Screen icons already carry their file's time, but iOS keeps the picture of an icon already added until the owner removes and adds it again.
- **The header draws the logo smooth.** `image-rendering: pixelated` suited the creature's pixels and would leave this one's curves jagged.
