# An export closes the old boards first and names what stays behind

The steps an export wrote imported on the new machine, ran each board's `join` line there, which starts its orchestrator, and only then closed the boards on the old one. In between, two hubs ran the same boards: both pulled the same issues, built the same ready tasks and answered the same asks.

Both exports' READMEs now give the order export, close, import, and the output of `export` and `import` says the same.

- **The export comes before the close**, since a closed board can't be exported: it is off the manifest's `sites`. What a board writes between the two is left behind, so the steps say to close right away. Reopen, under Closed boards on the Hub page, brings a board back.
- **Work only the old machine has is named**, read from git as the export is written: each branch's commits on no remote branch, and each worktree's uncommitted changes and commits on no branch, the repo's own folder included. The repos are the one each board works in and any its builder records name, each listed once, with every board on it. A branch a board lands on is counted whole and every other past it, so one unpushed land isn't named once for each branch cut from it. Main's build worktrees are left out: the hub makes them again.
- **The scripts left behind are named by board**, their folder with them, never their text, which may hold a secret typed into it. A hub export carries none; a board export carries those of a board with no repo, which are in the board's own folder.

Considered:
- Close, export, import: nothing is written after the export, but an export of a closed board is a second path through both exports, for the minute between two steps the owner takes back to back.
- Only the branches the builder records name: a branch made by hand, or by a session with no record, would be left unnamed, which is what the list is there to catch.
