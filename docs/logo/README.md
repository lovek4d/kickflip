# kickflip's logos

- **In use since 2026-12-25: the skateboard.** `skateboard.svg` is the drawing, and `skateboard-512.png` is it at 512 px on a transparent background. The app's own files are drawn from the SVG: `hub/icon-180.png`, `hub/icon-192.png` and `hub/icon-512.png` whole on #f2f2f7 (iOS gray), and `board/public/kickflip.png` at 192 px on a transparent background, cropped to the viewBox `112 112 656 656`. `node docs/logo/draw.mjs` draws them all, and `skateboard-512.png`, each straight at its own size, and `hub/logo.test.mjs` fails one that isn't the drawing as it stands. The headers draw the same shapes inline (`board/public/ui-page-header.js`), so their arrows can [show the state](../adr/2026-12-26-0700-the-logos-arrows-show-the-state.md).
- **Not in use, kept for reference: the skating creature.** `skating-creature-512.png` was `hub/icon-512.png`, unchanged. Nothing in the app reads it.

Neither is in the npm package. Why: [The logo is the owner's skateboard](../adr/2026-12-25-1730-the-logo-is-the-owners-skateboard.md).
