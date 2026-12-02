# Board server tests set the change quiet window to zero

`startServer` takes `changeQuiet`, the quiet window in ms before a burst of writes sends its one change signal. It defaults to 100, so the product is unchanged. `startBoard` (shared/start-board.mjs) and the two tests that call `startServer` themselves pass 0, so `settled()` and `close()` no longer wait out 100 ms after each change.

A burst of writes in a test can now send one signal per write instead of one for the burst, so a test that counts signals is checked when it runs.

The alternative, `settled()` firing a pending pass at once, would skip the debounce a test then never exercises, where a zero window keeps the same code path. The speed-up is a timing check, so it belongs in the perf bench, not the main suite (docs/adr/2026-11-13-2130-the-main-suite-holds-no-new-timer-waits.md).

Found by the timer audit (docs/test-determinism-audit.md, G2).
