# A test file that loses its Chrome runs once more

lovek4d/kickflip#2138. On 12/25 several browser test files failed on a landing and on a builder's own run with "Chrome's DevTools connection closed (code 1006)" and no check of theirs failing. Alone, each passed. The nightly runs every browser test, so one such loss would fail the night and file a task about nothing.

- **What counts as lost.** `shared/chrome.mjs` puts the code `ERR_CHROME_LOST` on the error of a call whose connection closed under it, and of a tab that can't open in a Chrome that had started. A file is run again only when that is why each of its failures failed; a test that failed only since another did (its parent, or a test in it) counts with that one. One failed check in the file, and it isn't run again.
- **Once.** `nodeTests` (`board/test-runs.mjs`) runs those files once more, together, each with a new Chrome, and what that run gives stands. So a landing, a hand-back, a builder's own run, a rerun on main and the nightly all do it.
- **It is said.** A run's lines name each file that ran again and the first run's saved output. The nightly's line in the hub's log does too, and `suite-state.json` keeps it.
- **Lost twice, it fails**, and the failure's second line says how that Chrome ended (the signal or the exit code, or that it is still running, so only the connection went) and the Mac's memory pressure.

**What was seen.** Chrome hadn't quit. Its processes were still listed just after each loss, the Mac's log has two of those Chromes ending normally over two minutes later, and it wrote no crash report. Four Chromes in two runs lost a page, within seconds of each other as far as their process ids tell, while the hub read the Mac as busy for its memory. What closed the connections isn't known, so the second line above is there to say more the next time.

Left out: opening the page again inside the test, since a test's page holds the state its earlier steps made.
