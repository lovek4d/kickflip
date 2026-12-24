# Each change to a saved copy's shape adds an entry of its own

The key of [a saved copy is keyed on its shape's number](2026-12-21-0856-a-saved-copy-is-keyed-on-its-shapes-number.md) was a number in `app.html`, raised by hand. Two branches built side by side each raised it from 10 to 11: git saw one line changed the same way twice and merged them with no conflict, so the second raise counted for nothing, and copies saved between the two lands would have been drawn by a page that reads them wrong.

- **A change that needs a new key adds a file** to `board/shapes/`, `YYYY-MM-DD-HHMM-<slug>.md`, saying what an older copy would read wrong. Two branches' files never conflict and never merge into one.
- **The key is a hash of the entries' names** (`hub/shell.mjs` `shapeOf`), filled into `data-shape` as the page is served, as `data-build` is. An entry's words can change without dropping any copy.
- **A board server or hub still running the code from before the list** serves the placeholder itself as the key until it restarts, so copies drop once more as it does.

Considered: the land raising the number itself when both the branch and main raised it since they split. It needs the land to know about one line of one file, and a merge made by hand still loses a raise. A list in one file, a line each, was passed over too: two lines added at its end conflict, which stops a land for no reason.
