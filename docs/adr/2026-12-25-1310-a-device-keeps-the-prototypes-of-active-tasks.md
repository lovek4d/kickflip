# A device keeps the prototypes of active tasks

Amended by [a device keeps the visuals and pictures of active tasks](2026-12-25-1800-a-device-keeps-the-visuals-and-pictures-of-active-tasks.md): `keepFiles` cleans up the visuals, by the task's thread.

Adds the row `prototypes` to [One table says what a device keeps, and for which tasks](2026-12-25-1050-one-table-says-what-a-device-keeps.md).
Amends [Served pages open from the worker's copy](2026-11-17-1900-served-pages-open-from-the-workers-copy.md): the
worker's copies of a board's prototypes and visuals go once their task leaves the active lanes.

## Context

Nothing of a prototype loaded until it was opened: the viewer, then its stage, then the option's files, 90 to 130 requests.
The stage is sandboxed in an origin of its own ([Previews run in a sandboxed opaque origin](2026-11-18-0523-previews-run-in-a-sandboxed-opaque-origin.md)),
so neither the service worker nor the browser's cache of the board's files serves it, and with the host asleep it never
opened. The owner asked for them to be "always ready to run", and for none to stay once a task is done.

## Decision

- **Every round of every active task, and each version shown on its thread, is kept**, by the table's row, category
  Active lanes. The sync carries it as it does notes, and the table's clean-up deletes it: Done, archived, deleted, folded
  or a round removed need no code of their own, and a device that was away compares when it next opens.
- **What is kept is a pack** (`board/prototype-pack.mjs`): the prototype's record, and the source of its options and of every
  file they import. A pack changes with its files, so an edited option comes with the next sync.
- **The reader sheet opens it with nothing asked of the host** (`board/public/ui-prototype.js`): the viewer in a `srcdoc`
  frame, and the stage in a `srcdoc` frame with the same `sandbox="allow-scripts"`, so an option reaches no more than it did.
  The app's scripts and styles are written in from the bundles the page runs. A module with no address can't import a
  relative path, so a pack names each import `kept:<file>` and the stage's import map gives its source.
- **What can't be packed opens from the host, as before:** an option with a computed import, its own or the page's address,
  or the page's stylesheet links. It is told by the text of its code, which a comment can trip; the cost is only a load.
- **An open prototype stays as opened** until its sheet closes, whatever becomes of its task: its frame holds all of it.
- **The worker's copies follow the same rule** (`dropPages`), and once a session everything saved of a site the hub no
  longer lists goes (`dropGone`).
- `prototype-kit.js` `phoneFit` never reads the app's stylesheet. Linked, it was unreadable from the stage; written in, it
  isn't, and would have changed how options lay out and cost seconds on a large one.

A page from before the row saves copies without it at the board's newest number, so the shape has an entry in
`board/shapes/`.

## Measured

2026-12-25, a copy of the hub board: 40 rounds on active tasks, of which 33 pack. Tap to first drawing, median. The host
was busy (load 12 to 50), so the times are provisional.

| | delay per answer | kept | from the host |
|---|---|---|---|
| Chrome, HTTP/2, three rounds | 50 ms | 0.20 to 0.23 s | 0.42 to 1.1 s |
| Chrome, HTTP/2, three rounds | 200 ms | 0.18 to 0.30 s | 1.1 to 1.9 s |
| Safari, iOS 26 simulator, HTTP/1.1, eight rounds, one tap each | 50 ms | 0.08 to 0.17 s, the first 0.49 s | 0.9 to 2.4 s, the first 9.4 s |

- The active tasks' sync answer goes from 1,467 KB to 2,439 KB, 399 KB to 633 KB gzipped. Later syncs send only the packs
  of a task whose prototypes changed.
- Packing and hashing unchanged files takes about 29 ms of a 257 ms board request.
- Each round drew the same HTML kept and from the host, but for times of day and minified code quoted in one.

## Considered

- **The worker answering for the stage:** it never sees a sandboxed frame's requests.
- **Versions in the sync and bodies fetched after:** a second path to fill, retry and clean up, for a first sync 235 KB
  smaller.
- **Leaving packs out under the browser's data saver:** the sync has no such switch for threads or notes, and Safari has
  no data saver to read.
- **Running prototypes hidden ahead of the tap:** several at once cost a phone memory and battery.
