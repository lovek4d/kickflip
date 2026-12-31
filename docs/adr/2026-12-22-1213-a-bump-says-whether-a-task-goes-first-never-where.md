# A bump says whether a task goes first, never where among the bumped

Amended by [one heavy job runs at a time on the host](2026-12-24-0130-one-heavy-job-runs-at-a-time-on-the-host.md): an orchestrator can also place an entry of the host's line by hand, ahead of the bumped.

Amended by [Force run is a group of its own, one step above a bump](2026-12-30-2110-force-run-is-a-group-of-its-own-one-step-above-a-bump.md): tasks on Force run go ahead of the bumped, `byRank` takes the place of `bumpedFirst`, and `first` holds the task's rank.

Amended by [what blocks a bumped task gets a soft bump](2026-12-30-2234-what-blocks-a-bumped-task-gets-a-soft-bump.md): the tasks that block a bumped one go after the bumped and ahead of the rest.

Status: accepted (the owner, 12/22)

lovek4d/kickflip#1867. The pull already took bumped tasks by when each was readied, while the lanes and every other
queue still listed whichever was bumped first on top. The owner: "Bumped tasks should retain their position within the
bump queue. Now that we decide when something gets pulled in based on when it was ready, the bumped section should
reflect its original order amongst the other bumped tasks", and "Should be simpler this way, dry and tidy".

## Decision

- **A bump is a yes or no to every sort.** Bumped tasks go ahead of the rest, and among themselves keep the order they
  would have with no bump: in each open lane, the lane's own order; in the pull and the hub's build slots, by when each
  was readied; in the land queue and the test line, by when each was asked for; in the orchestrator's waits and the
  board's launches, each list's own order.
- **Bumping again, or unbumping and bumping, moves nothing among the bumped.**
- **One helper**, `shared/turns.mjs` `bumpedFirst`, puts the bumped first and keeps the order given. A queued land or
  test ask holds `first` as true or false; an ask queued before this holds the bump's time there, which reads as true.

Supersedes "the earliest bump first" in [a bump goes first in every queue](2026-11-19-0242-a-bump-goes-first-in-every-queue.md),
[a bump marks the priority through every lane](2026-11-06-1700-a-bump-marks-the-priority-through-every-lane.md),
[the orchestrator's waits run the owner's words first](2026-11-18-0200-the-orchestrators-waits-run-the-owners-words-then-new-todo-in-progress-in-review.md)
and [every hub limit takes the same turns](2026-11-19-0800-every-hub-limit-takes-the-same-turns.md). The bumped tasks'
other waits now go down the lanes, oldest first, as the unbumped ones do.
