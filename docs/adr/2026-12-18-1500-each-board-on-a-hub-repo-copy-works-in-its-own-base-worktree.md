# Each board on a hub repo copy works in its own base worktree

lovek4d/kickflip#1738. Boards whose repo was picked by name shared one copy of it in the hub's repos folder, and one checkout: one board's pull moved the branch under the others, which then never heard of those commits, and two boards on different branches fought over what was checked out.

## Decision

- **One copy, a base worktree per board.** The first board on a repo clones it; each later one takes a worktree of that copy, with no download. A board's base worktree is `~/.claude/kickflip/bases/<route>` on the branch `kickflip/base/<route>`, and the manifest site records it as `base: {path, branch, copy}`. A rename moves neither, since a board's old routes stay reserved. `hub/base-worktree.mjs` is the one place that says which folder a board works in (`folderOf`) and which copy its worktrees share (`copyOf`).
- **The board's branch follows its base branch.** The poll resets the base worktree to origin's branch, so each board hears its own new commits. The copy's own checkout stays where it is.
- **A land fast-forwards the board's branch and pushes it to the base branch on origin** (`board/worktree.mjs` builderRepo's `lands`). Lands go one at a time on the host, and each fetches first, so the second of two boards on one branch rebases on the first's.
- **Task worktrees come from the same copy**, at origin's base branch as just fetched, and their records name the copy. Agents' briefs name the base as `origin/<branch>`, since no branch of that name moves in the copy.
- **Permissions are the base worktree's own.** Claude Code reads `.claude/settings.local.json` per folder, so a board's switches no longer reach the other boards on its copy. Claude Code's memory stays one per repo, whichever worktree a session runs in.
- **A close removes the base worktree, the tasks' worktrees and their branches**, and records the commit and permissions a reopen makes the base worktree again from. A worktree holding work that never landed stays, as does a base branch holding a commit no push took, or a base worktree holding uncommitted edits ([a close keeps a board's own worktree that holds uncommitted edits](2026-12-31-1207-a-close-keeps-a-boards-own-worktree-that-holds-uncommitted-edits.md)), and a delete refuses while any does. The copy goes with the delete of the last board on it.
- **A folder the owner picked never gets one**: those boards build from the folder itself.

## Existing boards

The hub moves them itself (`hub/move-boards.mjs`), as it starts and once a minute: each board once none of its tasks is building, landing or on Try. The base worktree starts at the commit the copy's own branch is on, so what the board hasn't pulled is still news to it, and takes the copy's permissions. Task worktrees and branches stay as they are. The board's running session carries on in the copy; its next one starts in the base worktree, fresh, since Claude Code can't resume a session from another folder.

A copy in the old place, a `.repos` folder inside a kickflip folder, first moves to the hub's repos folder, once every board on it is idle. `git worktree repair` points its worktrees at the new place, a link at the old one serves what still names it, and Claude Code's memory for the old folder is copied over. When the repos folder already holds that repo, the old copy stays and its boards keep using it.

Nothing is recorded until the worktree is whole, so a move cut short is made again by the next pass. A move that fails leaves the board working as before, and the hub's log says why, once for each new reason.

## Why not

- **A clone per board**: a big repo would download and store its history again for each board.
- **The base branch itself checked out in each base worktree**: git checks a branch out in one worktree at a time.

Amends [a new board chooses a repo and branch](2026-10-31-1636-a-new-board-chooses-a-repo-and-branch.md), [a kickflip clone is reset to origin on every poll and refresh](2026-11-09-1620-a-kickflip-clone-is-reset-to-origin-on-every-poll-and-refresh.md) and [a closed board can be deleted](2026-11-18-2300-a-closed-board-can-be-deleted.md).
