---
status: accepted
---

# A board's repo is fixed; only its branch changes

Board Settings used to let a board switch to another repo. No board has done it, and the switch left open tasks with worktrees and PRs behind on the old repo, while nothing moved or warned. It also let a board be pointed at a hub-made clone of a folder-based repo, with none of the local-board check New board has.

A board's repo is chosen when it is made and stays. `POST /_hub/board-repo/<route>` takes only `{branch}`: the board's clone fetches that branch, the manifest records it, and `repo-changed {branch, repo, previous}` goes to the board's session. A `github` or `remote` field is refused with 400, and a board that builds from a folder (`local`, the hub board included) is refused with 409, since its branch is the folder's own. The refusal of a non-GitHub remote while Tickets files GitHub issues goes, because the repo can no longer change.

Board Settings keeps the Repo row as the repo's name and branch, and its tap opens a sheet with the branch picker for that repo, stacked over settings. New board stays the way to work on another repo; the New sheet's source field no longer has a Change repo use.

This supersedes the Change repo parts of [a new board chooses a repo and branch](2026-10-31-1636-a-new-board-chooses-a-repo-and-branch.md) and [a pasted GitHub link picks any reachable repo](2026-11-01-1307-a-pasted-github-link-picks-any-reachable-repo.md).
