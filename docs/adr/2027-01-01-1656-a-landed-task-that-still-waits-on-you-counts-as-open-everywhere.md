# A landed task that still waits on you counts as open everywhere

lovek4d/kickflip#2342. The owner was refused Notify me on a task that had landed and waited for their own check: "Why is
bell refused here?" Then: "Structural issue? Why is the task lane not used for this check?"

The stored lane `done` says that a task's work landed or that it closed. The lane the owner sees is worked out from it: a
landed task with [an owner step](2026-11-04-0158-a-card-whose-code-landed-stays-in-review-while-an-owner-step-remains.md),
[an unfinished release](2026-11-18-0200-a-release-card-waits-in-in-review-until-its-release-is-published.md) or
[a Next set since](2026-12-05-1444-a-next-set-on-a-landed-task-holds-it-in-review.md) shows in In Review until their Done.
The menu went by the lane shown. The save looked again inside its edit, in case the task had closed meanwhile, and read the
stored one.

## Decision

- **The stored lane answers one question: has the work landed, or the task closed?** What follows a land asks it: lands
  and their worktrees, PR polls and reviewers, ticket moves, the release watch, owner checks, Reopen, times and migrations.
- **`isOver` (`board/is-over.mjs`) answers the other: is the task over for the owner?** It is in Done with nothing holding
  it open. What the owner or someone outside does with a task asks it, as does what runs on one.
- **The board draws from the same rule** (`holdsOpen`, in `board/domain.mjs` `workItem`), so a save and the page agree. A
  new thing that holds a landed task open is added there alone.
- **So a landed task that waits on the owner takes what any open one does:** Notify me, Force run, Block, a reminder and a
  stall. Its Slack thread and its issue's comments still reach it, and replies go back. A planner on it that died closes,
  another board's task or a PR that blocks it unblocks it, and it is never archived.
- **Landing still ends Force run.** One put on before is over, and one put on after the land stands until the Done.
- **A Done taken back on such a task puts it back waiting**, where it was made a reopened task before.

## Considered

- **Storing such a task in another lane.** It would move every check at once and need a migration, for nothing the owner
  would see.
- **Auto close and `item replace`** keep asking whether the work landed: what landed can't be replaced, and only the
  owner's Done ends what is left.
- **Linear's relations** do too: landing takes a task's blockers off, so counting it as open would take them off in Linear.

## Consequences

- A task whose every PR closed unmerged is drawn in Done even with a Next, as decided before. Only GitHub's state says so,
  which the stored task lacks, so `isOver` counts it as open. What checks the lane shown first still refuses it.
- With Mirror Linear issues on, a landed task that waits on the owner posts to its issue what its thread gained since the
  land.
