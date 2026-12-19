# The board's stylesheet is six files, linked in one order

Status: accepted (builder's cut, 12/19, as the ticket left it to the build)

## Decision

- **The cut follows the script that draws.** A rule sits with the rules for the same script's markup: `base.css` for the
  controls every view shares and the header, `cards.css` for the lanes and cards (`ui-cards.js` and what it calls),
  `threads.css` for messages, the composer and markdown (`ui-threads.js`, `attach.js`, `ui-markdown.js`), `sheets.css`
  for the sheets, Board Settings and the reader (`ui-sheet.js`, `view-settings.js`, `app-reader.js`), and
  `questions.css` for the questions sheet (`ui-questions.js`).
- **`page.css` is last and holds what must win.** A pending control's look, the phone's bottom bar, the desktop columns
  and the spacing of a review's markdown override rules of other files at equal weight, so they sit together at the end
  whatever script draws them.
- **Every page links the files one by one, right after `colors.css`, in the order base, cards, threads, sheets,
  questions, page.** A later rule wins a tie, so the order is part of the CSS. `board-css.test.mjs` holds every page to
  one order.
- **`style.css` stays as imports of the six.** A prototype, a visual or a shell a device kept from before the split
  names that file alone, and draws as it did. The app's own pages never link it: the hub versions, and the service worker
  keeps, only the files a page links, never one a stylesheet imports. A test's fixture page may link it.
- **Tests read the CSS through `board-css.mjs`,** which takes the files from a page's links. A rule can move between
  files with no test edit; a test names a media width, never a file or the order of its blocks.

## Why

`style.css` was past twice the size an agent reads whole, so each change to it was made on a part of it, and every
branch that touched the page met in the one file. The size limit's answer is to split along a seam, and the one seam the
page already has is its scripts: whoever changes `ui-threads.js` reads `threads.css`.

Nothing lists the new files for the hub: it versions every stylesheet a page links, its build stamp covers each, and the
service worker keeps whatever the shell links. So a new page and its files always arrive together.

A phone's first paint with nothing kept is no slower: over HTTP/2, as `tailscale serve` hands it the hub, at 40 ms and
10 Mbit/s, the median was 832 ms with the six links and 876 ms with the one file, and on the host itself 152 ms and
164 ms over HTTP/1.1. HTTP/1.1 over that slow link, which no device uses, was slower: 2,532 ms against 2,208 ms.
