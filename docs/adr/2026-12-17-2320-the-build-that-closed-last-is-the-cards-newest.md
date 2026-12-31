# The build that closed last is the card's newest

Status: accepted, 2026-12-17 (#1711). Superseded in part by [upgrades from before 0.34.0
go](2026-12-31-2002-upgrades-from-before-0-34-0-go.md): `land` takes no `--dir`.

## Context

A lander sent a build to its draft PR, and `builder resume` took the build back up on that PR. The builder handed back
with a judgment call, and the card went to In Review with no `calls` wait. `builder verified` then refused: "the build
hasn't handed back".

Since [a lander keeps its own record](2026-12-14-2103-a-lander-keeps-its-own-record-and-a-direct-land-refuses-unread-news.md),
the card has two build records. A resumed build keeps the start it had, so the lander's record, started later, was the
newest by start. While the build ran, being open put it first; once it handed back, the lander's finished record stood
for the card again, with no hand-back on it.

The orchestrator then ran `land <key> --dir <worktree>`. `--dir` is an item file's folder, so no record was found there,
the branch fell back to the task's id, and the commit count of a branch that doesn't exist read as "no commits beyond
main".

## Decision

- **A card's newest run is the open one, else the one that closed last** (agent-kinds.mjs `byLatestRun`), with the start
  only breaking a tie. The card's hand-back, its status lines' run, its recorded worktree and session, and the kind and
  model its lander runs as all read it.
- **`land --dir` naming the task's own worktree is `land` without `--dir`**: the board's finish, which on a board with
  pull requests pushes to the open PR.
- **A land of a branch that doesn't exist says so.**
- **`--title` replaces an open PR's title**, as `--body-file` replaces its body, on `builder done` and
  `builder verified`. It takes the PR title's standard and the task's ticket, and is refused before anything is pushed.

## Consequences

- A resumed build's hand-back opens its `calls` wait, and its verification pushes to the open PR, as a first build's does.
- What a PR board's finish has to send is still counted from the base branch, since a branch level with its base has
  nothing to review; commits beyond the PR's head are always beyond the base too.
