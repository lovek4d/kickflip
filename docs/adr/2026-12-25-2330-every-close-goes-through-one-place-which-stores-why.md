# Every close goes through one place, which stores why

Status: accepted, 2026-12-25 (lovek4d/kickflip#2091). Follows the shape of [The board stores who let a task
start](2026-12-25-0306-the-board-stores-who-let-a-task-start.md), for the other end of a task.

Amends:

- [A card stores its lane, and facts replace statuses](2026-11-07-1400-a-card-stores-its-lane-and-facts-replace-statuses.md)
  and [A card holds several PRs across repos](2026-11-03-1904-a-card-holds-several-prs-across-repos.md): PRs that all
  closed unmerged no longer close their task, and such a task can be reopened;
- [A board can work on any git remote](2026-11-02-1850-a-board-can-work-on-any-git-remote.md): a pushed branch gone from
  the remote no longer closes its task;
- [A Next set on a landed task holds it In Review](2026-12-05-1444-a-next-set-on-a-landed-task-holds-it-in-review.md) and
  [The owner's Done ends a bell with no push](2026-12-09-2115-the-owners-done-ends-a-bell-with-no-push.md): `owner_closed`
  is the cause `tap` now;
- [A finished ask waits in Todo with an orange Close](2026-11-12-2300-a-finished-ask-waits-in-todo-with-an-orange-close.md)
  and [The Close switch lets the orchestrator mark a task Done](2026-12-14-0230-the-close-switch-lets-the-orchestrator-mark-a-task-done.md):
  an agent's close asks for Auto close whatever the task began as;
- [A shared ticket closes only when every card on it is done](2026-11-21-1600-a-shared-ticket-closes-only-when-every-card-on-it-is-done.md):
  no close leaves the ticket open for an unmerged PR;
- [Every lane move but into Done and out of Todo is the orchestrator's](2026-12-18-1652-every-lane-move-but-into-done-and-out-of-todo-is-the-orchestrators.md),
  [Work on main never waits in In Progress](2026-12-25-1057-work-on-main-never-waits-in-in-progress.md) and
  [A split's ticket waits for Done unless the Close switch is on](2026-12-23-0156-a-splits-ticket-waits-for-done-unless-the-close-switch-is-on.md):
  a task whose every PR closed unmerged reopens like any other.

## Context

A task reached Done by many paths, each passing its own mix of `done`, `force`, `finishAsk`, `ownerDone` and
`ownerClosed`, and only the owner's own Done left a trace of why. Some paths closed a task nobody had finished:

- its PR was closed without merging;
- its pushed branch was gone from the remote, or had never been there;
- a PR linked to it had merged before the task was given it.

Asked whether a PR closed without merging should close its task, the owner said "No, it waits in review for your Done"
(December 18).

## Decision

- **A task stores why it closed**, `closed {by, at}`, until it leaves Done. The causes are one list, `CLOSES` in
  `board/close-cause.mjs`: the owner's `tap`; a `land`; a `merge`; an owner step's `check` that passed, or the `step`
  taken off a landed task; its `issue` closed upstream; the orchestrator's own close on the `switch`, a `split` and a
  task `replaced`; and `earlier`, for one closed before this. The list says what each cause may do: resolve open
  questions, end what still holds a landed task In Review, and whether it asks for Auto close.
- **`closeCard` in `board/close.mjs` is the way into Done.** `placeIn` refuses a move to Done with no cause or one the
  list lacks, so no other write can make one.
- **An agent closes a task only for a land, a merge, or with Auto close on.** `closeCard` checks the switch itself, for
  every cause that asks for it, and leaves the line and record that name it.
- **Work that ended without landing waits In Review for the owner's Done**, as a build with nothing to land does, and its
  thread says why once: a PR closed without merging, a pushed branch gone and not in the board's branch, or PRs that all
  merged before the task was handed over (`handed_over_at`). A merge the hub finds later still closes it.
- **The owner's Done on such a task closes its ticket too**, as it does on any other.
- **A merge resolves the task's open questions**, whichever command or poll finds it.
- **A task held for the owner's Merge by `land --dir` keeps that folder and repo** on `merge_ready`, so the tap lands the
  same build.
- **A migration gives each task already in Done its cause**, the archive's too: `tap` where `owner_closed` said so, else
  `earlier`. It brings none back open.

## Consequences

Names of causes are stored, not drawn, so renaming what the owner reads for a land or a merge changes none of them.
