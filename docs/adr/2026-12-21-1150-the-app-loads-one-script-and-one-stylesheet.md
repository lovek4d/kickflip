# The app loads one script and one stylesheet

Status: accepted, 2026-12-21 (#1797)

Amended by [The board draws first, and the sync fills in the rest](2026-12-21-1500-the-board-draws-first-and-the-sync-fills-in-the-rest.md):
the settings' and hub page's scripts are a second script, `bundle-late.js`, loaded once the page has drawn.

Amends [One app for the whole hub](2026-10-29-2005-one-app-for-the-whole-hub.md) and
[The board's stylesheet is six files, linked in one order](2026-12-19-0545-the-boards-stylesheet-is-six-files-linked-in-one-order.md)
on what a browser loads, and [Kickflip ships as a minified npm package](2026-11-01-2247-kickflip-ships-as-a-minified-npm-package.md)
on what the package holds.

## Context

The app loaded each of its scripts and stylesheets by itself: 80 requests and about 420 KB gzipped. On a slow link
(1.6 Mbit/s, 150 ms) the first task showed after about 5 s, and about half that in a trial with the files joined.

## Decision

- **The source stays as it was.** `app.html` lists plain scripts and stylesheets one by one, and that order is the
  bundle's. Prototypes, visuals and tests go on reading the files by name, and `/_hub/app/<file>` still serves each.
- **`shellHtml` swaps the lists for two links** (`hub/bundle.mjs` `linkBundles`): `/_hub/app/bundle.js` and
  `bundle.css`, the shared colours included. The hub and every board server write the same links; the hub alone builds
  and serves the bundles, on the first request for a version.
- **A version is a hash of the files' text.** npm gives each file it installs one fixed time, so a time and a size can't
  tell two releases apart. The scripts and the stylesheet have a version each, so a CSS edit leaves the script cached.
- **Each file is minified by itself, then joined.** `AppFiles`, the last statement, says where each file starts, so a
  freeze's record ([The page records its jumps, slow taps and freezes](2026-12-18-2245-the-page-records-its-jumps-slow-taps-and-freezes.md))
  still names the file behind it.
- **Local names stay whole.** Shortening them saves 11 KB more, compressed, and would take the function names out of
  those records and out of the error stack a board that can't draw offers to copy.
- **Brotli once, gzip until then.** Its best level takes a few seconds, so it runs off the hub's event loop, and gzip
  answers until it is done.
- **The npm package ships both bundles ready-made** (`scripts/build.mjs`, `hub/bundle/`), as it has no esbuild. A clone
  has it as a devDependency; one without `node_modules` serves the files joined but not minified, and logs why.

## Consequences

- The scripts go from 369 KB to 154 and the stylesheets from 51 KB to 21, in two requests.
- An edit to one script sends the whole script again, about 154 KB, where it sent that file alone.
- A script that throws as it loads stops the ones after it, which separate files didn't.
- A device keeps the old single files in the service worker's cache until its browser clears them.

## Considered

- esbuild as a runtime dependency: a platform binary for every install, in a package with no dependencies.
- Minified files served one by one: about 187 KB saved rather than 245, and the 80 requests stay.
- A source map: it helps a browser's developer tools, but not a copied stack or a freeze's record.
