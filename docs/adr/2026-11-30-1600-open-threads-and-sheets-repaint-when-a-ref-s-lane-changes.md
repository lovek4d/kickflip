# Open threads and sheets repaint when a lane their rings draw changes

A task link's lane ring reads the board's live items when drawn (ui-links.js linkContext), but three surfaces repainted
only when their own text changed, so a ring kept its card's old lane after the card moved.

- An open thread's signature (app-threads.js renderThread) now holds the lanes of the cards its rings name beside its lines and view.
- The open notes sheet (app-reader.js refreshNotes) and the open questions sheet (app-questions-sheet.js refresh) record
  the lanes their rings were drawn with and draw again when the board lands with those lanes changed; app.js render
  calls both.

Each surface compares only the lanes of the cards its drawn links name (ui-links.js ringKeys, ringLanes), read from the
html it drew, so a card the surface doesn't name moving lanes repaints nothing.
