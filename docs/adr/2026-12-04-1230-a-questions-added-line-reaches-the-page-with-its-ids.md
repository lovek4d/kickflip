# A Questions added line reaches the page with its ids

`domain.mjs` `threadOf` read a stored `questions-added` line's `questions` to set `open`, and left the ids out of the line it returned. The page needs them: without them `ui-threads.js` drew a link to `questions.html#…` in place of the sheet's button, and following that link scrolled the task to its top before the sheet opened. The sheet also had no batches to head or to open an all-answered topic on.

`threadOf` returns the ids on the line. A test takes a line as stored through `threadOf` and `threadMessages`, since a test that hands the page a hand-written thread line passes whatever `threadOf` drops.

Follows [a questions-added line is stored and stays in the thread](2026-11-13-0130-a-questions-added-line-is-stored-and-stays-in-the-thread.md).
