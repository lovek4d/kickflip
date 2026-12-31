# A fold opens and closes in one step

lovek4d/kickflip#2207. Whether a fold (a `<details>`: a task, a lane, New, a fold in a thread) is open is kept twice: on its element, and in the page's record, which every redraw draws from. A tap changed the element at once, and the record only from the browser's `toggle` event, which comes a task later. A redraw between the two drew the old state, so a task just closed opened again when another was tapped at once. The owner: "this should just be fundamentally atomic".

## Decision

- **`BoardUI.setFold(d, open)` (`board/public/ui.js`) is the one way to open or close a fold.** It changes the element and its record in the same call, so no redraw can come between. A tap or key on any summary goes through it, by one click listener on the document that takes the click from the browser, and so does code that opens a fold.
- **A view records its own folds by `BoardUI.foldKind({has, isOpen, save})`:** a board its tasks (`state.openItems`) and its lanes, the hub page its New. Any other fold is in `ui.js`'s `openFolds`. What a task does as it opens or closes, such as drawing its thread or sending its removed chips, is called from its `save`.
- **Only `ui.js` hears `toggle`, for a fold the browser opens itself,** as find in page does. It acts only when the element differs from the record.
- **A redraw never reads a fold's state from the page.** A task that changes lane closes by leaving `state.openItems`, and what follows its closing runs once the repaint is over. The address still selects it, as in [An open card closes when its lane changes](2026-11-16-0915-an-open-card-closes-when-its-lane-changes.md): only the owner's own closing drops it.
- **While a search, a chain or a tag opens lanes, a lane opened or shut stores nothing,** as before, so each goes back to its own state after. The page holds the tap until then ([A lane tapped while the board is narrowed stays that way](2026-12-30-2350-a-lane-tapped-while-the-board-is-narrowed-stays-that-way.md)). New is opened by a search alone, so a tap on it is stored during a chain or a tag.
- A test in `board/view.test.mjs` refuses a `toggle` listener, or a fold's `.open` set, anywhere else in the page's scripts.

## Considered

- **Closing the task in its own tap, for tasks alone.** It leaves the same gap in every other fold.
- **A change number on each fold.** Numbers settle changes that arrive out of order, and here there is one change, written in two places at two times.
