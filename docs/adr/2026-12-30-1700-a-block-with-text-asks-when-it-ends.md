# A block with text asks when it ends, and one without just unblocks

Superseded in part by [a change on a pull request wakes the orchestrator only through its own wait](2026-12-30-1645-a-change-on-a-pull-request-wakes-the-orchestrator-only-through-its-own-wait.md): the daily wake is gone, its GitHub tick included.

lovek4d/kickflip#2162.

A block in words had no clock of its own. The orchestrator checked it on the daily wake's walk over every lane, so a condition that held at noon could wait until the next morning, and that walk read every task on every board each day to find the few that had one. A block by a time ended by itself, but on a Todo task it then asked the orchestrator what to do, with nothing written down to act on. The owner's timed Block, the orchestrator's `--blocked-until` and `--block-reason` were each stored and ended in their own way.

The owner: "block by either task or time wakes if text attached, else just unblocks", "Each block says when to look next", and "I think every blocked until should apply this yeah? Even user set, single flow".

## The rule

A block ends once the tasks and PRs it names have ended and its time has come, whichever of the two it has.

| | Without text | With text |
| --- | --- | --- |
| A task or PR | unblocks as it ends | checked as it ends, never before |
| A time | unblocks then | checked then |
| Both | unblocks once both are over | checked once both are over |
| Neither | not a block | checked 4 hours after it was set |

- **Without text it just unblocks.** A ready task goes to the pull, a paused build resumes, a verified one lands, and nobody is asked anything.
- **With text the task stays blocked and the orchestrator is asked to check it**, by the `block-check` wait. It clears the text (`--blocked-until ""`), which unblocks the task, or says what to wait for next: a time (`--look`) or a task (`--blocked-by`). That closes the wait, and it opens again then. A check nobody answers stays the one wait, reminded of like any other.
- **A blocker closed without landing still asks whether the task applies**, text or not. With text the one check asks both.

## One record

Whoever sets it, a block is stored the same way beside the task's `deps`, and one check a minute ends it (`board/blocks.mjs`, `server.mjs` `checkPickUps`):

- `blocked_until`, the text. It holds words only.
- `block_time`, when the block ends, or with text when it is checked. The owner's timed Block sets the same field.
- `block_due_at`, when the time came with text still to check.
- `held` says only that the owner set the block, so the board can say so and offer Unblock.

A task has one time. Setting a new one never brings the owner's forward: the later stands. Their Unblock takes the time off whoever set it, and text left is checked at once.

`pick_up_at`, `unblock_timed` and `block_reason` go, with `--block-reason`. A reason was a second text nobody was asked to check. The migration `one-block` stores each block on a board as one record. A reason becomes the block's text while something still blocks the task, and text with nothing to wait for is checked 4 hours after the upgrade.

## Saying when

- **`--look <length|time>`** on `item set` and `item add` says when to check the text: `1h`, `3d`, `2027-01-02T09:00`. It is a time and nothing else, so what it can't read (`1/8 17:00`, `2027-01-08 5pm`) is refused with the forms it takes.
- **`--blocked-until` takes a length too**, `3h` as well as a date. Other words are the text, a date among them included.
- A day its month lacks, such as 2027-02-30, is refused by both. It used to be read as the next month's.
- Both commands print when the block ends or is next checked.
- The Block sheet gets no new field. The owner's words are checked 4 hours on, and no longer wake the orchestrator as they are typed.

## Past Todo

The end of a block opens no wait of its own there either. The waits a block held are owed from its end ([a wait a block held is owed from the block's end](2026-11-17-2028-a-wait-a-block-held-is-owed-from-the-blocks-end.md)), and they cover each task that nothing moves by itself:

| The task | What moves it, or whose wait it has |
| --- | --- |
| A paused build | it resumes |
| A verified build | it lands |
| A build that stopped or went quiet | `stale` |
| A build handed back | `calls` or `checking` |
| In Progress with nothing building it, and no Next | `unowned` |
| A PR that needs someone | `pr-state` or `pr-comment` |
| In Progress with nothing building it, and a Next in words | nothing: its Next says who moves it |
| In Review with no PR that needs anyone | nothing: it waits on its review |

The last two rows used to be asked about and no longer are. What to do once the block ends belongs in the block's text, which is checked.

`block-check` opens in every lane, also while the block itself has the task's build paused.

## The daily walk goes

Every block in text now has its own check, and a task stuck with no wait is a wait the board is missing, to be added there. The daily wake keeps only its GitHub tick.

## Considered

- **Checking text on a block by a task every 4 hours as well.** The text is about what to do once the task ends, so an earlier check has nothing to find.
- **Asking what comes next on each timed end**, as Todo did. With nothing written down there is nothing to check.
- **A field for the check's time on the Block sheet.** The owner's own words said when, or 4 hours does.

## What it changes

Replaces the daily walk of [the orchestrator reviews every lane on a schedule](2026-11-06-1653-the-orchestrator-reviews-every-lane-on-a-schedule.md) and all of [a pick-up time ending on a Todo task opens a wait](2026-12-10-0201-a-pick-up-time-ending-on-a-todo-task-opens-a-wait.md).

Amends:

- [Blocked-until takes a time and ends by itself](2026-12-10-0303-blocked-until-takes-a-time-and-ends-by-itself.md): how the time is stored, and that the orchestrator's block and the owner's end apart.
- [An unblock past Todo waits on the orchestrator](2026-11-07-1500-an-unblock-past-todo-waits-on-the-orchestrator.md): only a blocker closed without landing opens the `unblocked` wait.
- [A block holds only the launch](2026-12-17-2200-a-block-holds-only-the-launch.md): the same, for what follows an end past Todo.
- [Nothing waiting on the orchestrator is missed](2026-11-05-2358-nothing-waiting-on-the-orchestrator-is-missed.md): the reason, and when a condition is checked.
- [The owner adds and removes blockers by hand](2026-12-04-2330-the-owner-adds-and-removes-blockers-by-hand.md) and [a block says what ends it](2026-12-24-1115-a-block-says-what-ends-it.md): the owner's words wake nobody as they are set.
- [The owner's hold is a block](2026-11-15-2230-the-owners-hold-is-a-block.md): its storage.
- [The owner's acts remind in a minute, the rest in ten](2026-12-24-1322-the-owners-acts-remind-in-a-minute-the-rest-in-ten.md): the wait table gains `block-check`, which ends once the text is cleared or waits for something else and which nobody else can have, and `unblocked` is held by a block and a pause only.

No entry in `board/shapes/` is due: the built card's fields keep their meaning, and a saved copy's extra `blockReason` is read by nothing.
