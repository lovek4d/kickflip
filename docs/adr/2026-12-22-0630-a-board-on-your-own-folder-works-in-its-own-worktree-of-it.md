# A board on your own folder works in its own worktree of it

lovek4d/kickflip#1831. A board picked by folder worked in the folder itself. Its lands and pulls needed the folder on the board's branch, so the owner switching branches, or keeping uncommitted edits there, stopped the board, and one folder could hold only one board.

## Decision

- **The folder is the copy.** A board on the owner's folder gets a base worktree as one on a hub copy does ([each board on a hub repo copy works in its own base worktree](2026-12-18-1500-each-board-on-a-hub-repo-copy-works-in-its-own-base-worktree.md)), taken from the folder's own repo with nothing cloned. The record is marked `folder: true`. The hub never resets or switches the folder, and a close or delete never removes it.
- **A land still updates the folder.** It lands on the board's own branch in the base worktree, then moves the folder's base branch forward to it (`hub/base-worktree.mjs moveFolder`). The folder's files move with it when that branch is checked out; with the folder on another branch, only the branch moves.
- **An edit of the owner's is never overwritten**, whether uncommitted, not in git yet or in a file git ignores. When a landed commit touches such a file, or the folder's branch has commits of its own, the folder stays exactly as it is. The work has still landed, and an orange line in the thread says the folder is behind and why. When the hub runs from that folder, the line says it runs older code than the base branch.
- **What landed isn't lost while the folder is behind.** The repo keeps it in `refs/kickflip/landed/<branch>`, which every board on the folder builds on and lands on. Each pull tries the folder again and shows the reason on Main's refresh icon until it moves.
- **The board follows the folder.** A commit the owner makes there reaches the board on its next pull, build or land. A commit made by hand in the base worktree goes to the folder the same way; `refs/kickflip/followed/<board's branch>` tells it from a commit the owner has since amended away. When both have moved on, the pull, build or land refuses and names the rebase to run.
- **Origin is optional.** A repo with none lands and follows the folder all the same. With one, the pull fetches it, and the land pushes to it when the board's switch is on.
- **Any number of boards use one folder.** A lock in the repo's `.git` takes their pulls and lands of the folder one at a time. `kickflip join` in a folder with several boards lists them; `--name` picks one of them, or adds another.

## Existing boards

The hub moves them as it does those on its own copies (`hub/move-boards.mjs`), once none of the board's tasks is building, landing or on Try, and leaves the folder as it was. A board whose folder isn't the top of a git checkout, or whose branch has no commit yet, keeps working in the folder.

## Consequences

- A file git ignores, such as a `.env`, isn't in the base worktree. The folder's `.claude/settings.local.json` is copied into it, and `node_modules` cloned ([A worktree clones its checkout's node_modules](2026-12-22-1740-a-worktree-clones-its-checkouts-node-modules.md)).
- The board's session starts in the base worktree, so a session from before the move isn't resumed there.
- A local board's builds are measured against its own branch, `kickflip/base/<route>`, since the folder's can be behind.

## Why not

- **Refusing the land while the folder has edits or another branch out**, as before: the board waits on the owner for nothing its work needs.
- **Stashing the owner's edits around the move**: a stash that doesn't apply again leaves the folder in conflict.
- **Never updating the folder**: the hub runs from one, and would run old code after its own lands.

Amends [a New board can anchor on a folder on this Mac](2026-11-18-0724-a-new-board-can-anchor-on-a-folder-on-this-mac.md), [kickflip join adds the current repository as a board](2026-11-03-0248-kickflip-join-adds-the-current-repository-as-a-board.md), [a local board's Main pulls from origin on its own](2026-11-03-1914-a-local-boards-main-pulls-from-origin-on-its-own.md) and [each board on a hub repo copy works in its own base worktree](2026-12-18-1500-each-board-on-a-hub-repo-copy-works-in-its-own-base-worktree.md).
