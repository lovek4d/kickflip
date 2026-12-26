# A land leaves the browser tests it didn't edit to the nightly

lovek4d/kickflip#2138. Amends [Lands and builders run only the tests a change affects](2026-11-12-2104-lands-and-builders-run-only-the-tests-a-change-affects.md): the selection stays, and a land's run of it leaves out the browser tests of the files the change doesn't add or edit. On the board's recorded landings the files that start a Chrome took over a third of the run's file-seconds, and nearly any change to page code reached all of them.

- **What a land runs.** Its first stage is as it was: the repo-wide checks and the test files the change adds or edits, browser tests included. The rest of the affected files run in the second stage with `KICKFLIP_BROWSER_TESTS=off`, and the land's line says how many run without their browser tests.
- **Their browser tests are skipped, not the files.** Many of these files also hold tests that need no Chrome. `chromeInstalled` (`shared/test-helpers.mjs`) reads false under that setting, so a browser test skips as it does on a computer with no Chrome, and the rest of its file still runs.
- **Which files are browser files** comes from what a file imports: the name in `board/test-map.json`'s `browser`, `chromeInstalled`. `board/affected.test.mjs` fails a test file that starts a Chrome without it. A file's name says nothing.
- **The nightly runs every test**, and files a task when one fails, as before.
- **A release needs them all.** `scripts/release.mjs` waits for GitHub's push runs, where no browser test runs, as Chrome isn't where the tests look. What ran them on a release was its own land, which bumps `package.json` and so runs every test file. That land keeps its browser tests, has the nightly's time limit, and no longer excuses a failure main shares: it waits on main's fix, since it ships what main holds.
- **The cost**, which the owner accepted: a build that breaks scrolling or a sheet, without touching that test, reaches main and is found the next night. It isn't released.

A browser test waits for what it needs where the page can say so, else two frames: the first fires the scroll events, animation callbacks and size observers, and the second what those did. A test that something does *not* happen may wait longer. One checked at several widths, in both colours or at several phone slides is only checked in those where the code under it differs.

Left out: dropping whole browser files from a land, which loses the tests in them that need no Chrome; and a list of browser files kept by hand, which a new file would be missing from.
