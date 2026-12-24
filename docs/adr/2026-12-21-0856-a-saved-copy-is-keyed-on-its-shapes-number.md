# A saved copy is keyed on its shape's number

The page keeps copies of the data it shows: each board's copy, and the hub page's and settings' answers. They were keyed on `data-build`, a hash of every app file's version (`hub/shell.mjs` `shellHtml`), so any page file change dropped them all and the next open refetched about 1,471 KB, measured by changing only `data-build`, though the data's shape rarely changes (#1801).

- **The key is `app.html`'s `data-shape`.** A copy, and `copyVersion` in localStorage, carry it, and a page reads only its own shape's. A board out of reach still reads any shape's, guarded.
- **A change gives it a new value** by adding an entry, never by a number raised by hand ([Each change to a saved copy's shape adds an entry of its own](2026-12-24-1146-each-change-to-a-saved-copys-shape-adds-an-entry-of-its-own.md)), when it makes the page read saved data another shape would get wrong: a field of `api/board`, a thread, notes, the hub page's answer or a settings answer is renamed, removed, changes type or meaning, or is added and the page needs it to draw. A field the page draws without when it is absent needs no raise.
- **Changed values need no raise.** A kept copy catches up by the changes since its number, and the server hashes each record it builds (`board/sync.mjs`), so a record the new server code builds differently is sent again.
- **A forgotten raise costs one load, not the board.** A saved copy that throws while drawing is dropped and the live answer draws.

Considered: a hash of the shape taken from a fixture board in a test or the server. A fixture holds only some of the optional fields, so it would miss changes while looking like a guard.
