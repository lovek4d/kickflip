# The board page's HTML is a file of its own

`board/public/app.js` came within 1 KB of the 48 KB limit on a source file, so one whole job moves out of it: writing the board view's HTML. `board/public/app-markup.js` holds it, with the icons and buttons only that HTML uses, and sets `BoardView.markup`, so its callers call it as before. It takes a title and gives back HTML, and shares nothing with a mounted board.

The place a board keeps over a reload stays in `app.js`: it shares what each board kept with `BoardView.create`.
