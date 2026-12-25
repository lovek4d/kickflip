# Every lane move but into Done and out of Todo is the orchestrator's

Status: accepted, 2026-12-18 (lovek4d/kickflip#1739)

Amended by [a reopened task whose work restarts goes straight to In Progress](2026-12-20-2030-a-reopened-task-whose-work-restarts-goes-straight-to-in-progress.md):
`builder resume` also restarts a Done or reopened task's work, with a new build.

Amended by [builder resume takes any task In Review or Done back](2026-12-25-0245-builder-resume-takes-any-task-in-review-or-done-back.md):
it no longer refuses a build that landed, or whose worktree is gone, and one that is landing keeps the words.

Amended by [every close goes through one place, which stores why](2026-12-25-2330-every-close-goes-through-one-place-which-stores-why.md):
`item reopen` takes back a task whose every PR closed unmerged.

Amends:

- [the board CLI is one allowed command](2026-12-05-0040-the-board-cli-is-one-allowed-command.md), which allowed the
  command and said nothing of which lane moves it may make;
- [a Done card stays Done when commented, and only Reopen moves it back](2026-11-18-2359-a-done-card-stays-done-when-commented-and-only-reopen-moves-it-back.md),
  where only the owner's Reopen takes a task out of Done;
- [builder resume takes an In Review task back to building on its open PR](2026-12-10-1028-builder-resume-takes-an-in-review-task-back-to-building-on-its-open-pr.md),
  which refused a task with no PR;
- [a Reopen reopens the card's ticket](2026-12-16-1631-a-reopen-reopens-the-cards-ticket.md), whose Reopen was the owner's alone.

## Context

The orchestrator could not take a task out of Done, send one to In Review that had nothing to build, or resume a build
that landed nothing. Each waited on a tap from the owner, or on a hand edit of the board's files.

The owner: "I was more thinking moving out of todo and moving into done should be on a check", and of the rest,
"Everything else should always be allowed, core functionality for the orchestrator".

## Decision

Into Done stays the owner's, a land's, a merge's, or the orchestrator's while the Close switch is on. Out of Todo stays
the owner's Implement, or the orchestrator's while Auto implement is on. Every other move is the orchestrator's, with
no setting:

- **`item reopen <key> --text <why>`**, Done to In Review (lane-moves.mjs `reopenItem`): the owner's Reopen, its
  `reopened_at` and its ticket's reopening included, with the line "Moved to In Review: reopened, <why>". The task then
  closes on the owner's Done, the Close switch on or not, as any reopened task does. It refuses a task the board doesn't
  show in Done, and one whose every PR closed unmerged, which reads Done whatever its `reopened_at` says.
- **`item review <key> --text <why>`**, In Progress to In Review (`sendToReview`): sets `nothing_landed_at`, the fact a
  verified build with nothing to land sets, with the line "Moved to In Review: sent to review, <why>", and the task waits
  for the owner's Done. A build the orchestrator stopped has its record closed, its worktree kept. It refuses:
  - while a run that can change code is open or marked to resume;
  - a build handed back or waiting to land, which `builder verified`, the land or `builder resume` moves, and for which
    "nothing landed" would be untrue;
  - a task with a PR or a pushed branch, whose state decides its lane.
- **`builder resume <key> --text <t>`**, In Review to In Progress, with or without an open PR (resume.mjs
  `reworkInReview`). With none, the wait for the owner ends first: `nothing_landed_at`, `merge_ready` and the land state
  go, so a verified build waiting for its Merge can't merge until its builder finishes again. It refuses a landed or
  merged build, one that is landing, and one whose worktree is gone.

`item reopen` and `item review` are the orchestrator's alone: a builder's, planner's or other agent's call is refused.

Each move sets the fact the lane is read from ([a card stores its lane, and facts replace statuses](2026-11-07-1400-a-card-stores-its-lane-and-facts-replace-statuses.md)),
so `laneOf` stays the only rule and no settle pass moves the task back.

## Considered

- `item move <key> <lane>`. It would store a placement the facts don't back, which the settle pass undoes, or which
  needs a second rule to hold.
- A setting for each move. The owner wants them always on, so a switch would only be a way to break the orchestrator.
