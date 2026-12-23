# Looking up your GitHub name never holds the board

Extends [Making a worktree never holds the board](2026-12-22-1835-making-a-worktree-never-holds-the-board.md).

A build's branch starts with the board's `github_login`, else gh's signed-in user
([Builder branches are named by user, board and ticket](2026-11-18-1220-builder-branches-are-named-by-user-board-and-ticket.md)).
The lookup held the board server until GitHub answered.

## Decision

- The lookup holds no event loop, so `boardBranch` and `branchName` are async.
- Whoever asks while it runs shares its answer, so starts at once ask once. A found name is kept for the process; finding
  none isn't, so a login made later is found.
- A gh stopped by a signal answered nothing, so the start fails instead of naming a branch without the user. A stopping
  board server holds that start, as it does any it cut off
  ([A stopping board server starts nothing and holds a start it cut off](2026-12-11-1925-a-stopping-board-server-starts-nothing-and-holds-a-start-it-cut-off.md)).
