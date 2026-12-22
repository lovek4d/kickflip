# A test's touches carry their own times

Chrome takes a lifted finger's speed from its events' times and coasts the page on it. Touches sent over the DevTools
protocol are timed as they arrive, so on a busy host they are unevenly spaced, and the coast can run a scroll
backwards. A test that reads where a drag left a page could then fail a land by chance.

A test that drags sends each `Input.dispatchTouchEvent` with its own `timestamp`: the moves evenly spaced, and the
lift well after the last move, so the finger is held still and nothing coasts (board/sheet-touch-stays.test.mjs).
No timer waits for it.
