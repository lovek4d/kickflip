# A land always pushes its base branch

Board settings had a "Push main after a land" switch. The owner: "Should push main after land even be a setting? Isn't that only relevant to no pr merge to main, and in that case we always push main after landing?" It mattered only where a task lands on the base branch itself, and off could only leave that branch unpushed.

Off also lost work. The hub resets its own copy of a GitHub repo to origin on every pull ([a kickflip clone is reset to origin on every poll and refresh](2026-11-09-1620-a-kickflip-clone-is-reset-to-origin-on-every-poll-and-refresh.md)). Turning PRs off asked for the switch, but it could be switched off again afterwards. From then on a land closed its task with the commit only on the copy's branch, and the next pull threw it away.

## Decision

- **A land on the base branch pushes it whenever the repo has an `origin` remote** (`git.mjs hasOrigin`), on the hub's copy and on the owner's own folder alike. With no origin there is nothing to push, and the land closes its task as before.
- **The switch goes** from Board settings, `permissions.mjs PERMISSIONS` and the refusal that asked for it before PRs go off. The unpushed fault and a release's untagged state ask for an origin instead.
- **A `Bash(git push origin main)` rule already in a folder's settings.local.json stays.** It may be the owner's own. The hub neither reads nor writes it.
- **The push line counts the commits it took along.** On the owner's folder a land sits on top of commits made there by hand, so its push sends those too: "Fast-forwarded and pushed main to origin with 2 unpushed commits". The count is the commits under the landed one that no branch of origin holds, as last fetched. It includes an earlier land's commit whose own push failed.

A failed push keeps the task open, as [a land pushes before it cleans up](2026-12-02-1100-a-land-pushes-before-it-cleans-up.md) has it.

## Consequences

- A board on the owner's folder that had the switch off starts pushing with its next land.
- A folder whose origin refuses the push, such as a clone of a repo the owner can't write to, keeps each task open until origin takes it or the remote is removed. There is no switch to land there without pushing.
- A new board's session has no allow rule for pushing main itself. The land runs the push, not the session.

Amends [Board settings grant a board's session permissions](2026-11-03-1921-board-settings-grant-a-boards-session-permissions.md) and [Finishing a build is one step](2026-11-04-1611-finishing-a-build-is-one-step.md), and what [a land waits for your Merge](2026-11-04-2100-a-land-waits-for-your-merge.md), [Landing is one choice](2026-11-05-0200-landing-is-one-choice-draft-pr-ready-pr-or-merge.md), [the hub board shows Landing](2026-11-05-1100-the-hub-board-shows-landing-and-defaults-to-merge.md) and [a land pushes before it cleans up](2026-12-02-1100-a-land-pushes-before-it-cleans-up.md) say of the switch.

Considered: refusing to turn the switch off on a hub copy, which kept a switch with one safe position; having the pull keep unpushed commits, when a copy is meant to match GitHub exactly.
