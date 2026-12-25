# A failing main waits on one board's orchestrator

Amends [a red test run on main is a hub fault, and a release refuses it](2026-12-17-1153-a-red-test-run-on-main-is-a-hub-fault-and-a-release-refuses-it.md): the fault no longer shows on the board's page alone.

lovek4d/kickflip#2072. GitHub's tests failed on main for hours, across many landings, and no wait or event told the orchestrator: the red line was for the owner to see. A land runs the suite on a Mac, so a failure that only Linux has passes every land.

- **The stored fault is the source.** The hub's `main-ci.json` already holds it. The board reads that file (`board/main-wait.mjs`) and opens a `main` wait, ahead of the board's other work with the test runs past their limit. It ends with the fault.
- **One board is told.** The hub stores `board`, a route, on each fault: the first board its manifest lists on that repo and branch, so the longest registered, and it keeps that one while it is still on them. Picking at the board would need each board to read every other's settings.
- **Once per failure.** `failed_since` is when the stored `failure` last changed, compared whole, and it is the wait's `since`. A newer run failing the same test changes only the link in the wait's next step; another test makes a new wait, which wakes. A log that names no test is one failure, whichever run it is.
- **Answered by its fix.** `main fix <task>` names the open task that fixes it, in `data/main-fix.json`, and the wait closes. Until then it reminds like any owed wait.
- **A fix that didn't work comes back.** A named task that is done holds the answer for an hour, since the hub keeps the last finished run until the fix's own finishes. Main still failing after that, or a named task that is gone, opens the wait again.
