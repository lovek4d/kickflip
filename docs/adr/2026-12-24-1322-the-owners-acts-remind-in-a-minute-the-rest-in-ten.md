# The owner's acts remind in a minute, the rest in ten

lovek4d/kickflip#1996, 2026-12-24.

Amended by [a reminder about something already seen comes less and less often](2027-01-01-2216-a-reminder-about-something-already-seen-comes-less-and-less-often.md): a wait picked up and unchanged backs off from 10 minutes to 4 hours, and a reminder names only the waits that are due. [A request met on another task](2027-01-01-2217-a-request-met-on-another-task-ends-by-the-orchestrators-word.md) also ends the `grill`, `prototype`, `visual` and tapped `brief` waits.

Amended by [a block with text asks when it ends, and one without just unblocks](2026-12-30-1700-a-block-with-text-asks-when-it-ends.md): the `block-check` wait ends once the block's text is cleared or waits for something else, and nobody else can have it. `unblocked` opens only for a blocker closed without landing.

Amended by [a quiet run is asked about at 30 minutes, then hourly once left](2026-12-31-0355-a-quiet-run-is-asked-about-at-30-minutes-then-hourly-once-left.md): a run is quiet after a time of its own, 30 minutes, not the 10 below.

Supersedes the times in [nothing waiting on the orchestrator is missed](2026-11-05-2358-nothing-waiting-on-the-orchestrator-is-missed.md), [an unread request re-wakes the orchestrator in 1 minute, and Stop names it](2026-11-18-1400-an-unread-request-re-wakes-the-orchestrator-in-1-minute-and-stop-names-it.md) and [a message read and not answered reminds the orchestrator a minute after its turn ends](2026-12-24-0036-a-message-read-and-not-answered-reminds-a-minute-after-the-turn-ends.md), and the daily look, the command and the last-word log of [orchestrator waits keep a history, and waits history audits it](2026-11-16-1400-orchestrator-waits-keep-a-history-and-waits-history-audits-it.md). Amends [a step the board doesn't take in 15 minutes is the orchestrator's](2026-12-23-1900-a-step-the-board-doesnt-take-in-15-minutes-is-the-orchestrators.md), now 10.

## Context

A wait was reminded of after a minute, 15 minutes or an hour, by its kind, whether it was picked up and whether its message had an answer, on a clock all but the owner's messages shared. Eleven days of reminders held 34, and 8 of those named a build a usage pause or a busy Mac was holding, which the orchestrator could do nothing about.

The owner: "Why were you getting reminders for something you'd rightfully left? Is there a more robust solution? I would actually want 1/10 instead of 1/15. Things should not wait if they shouldn't wait, and shouldn't wait long if they should wait."

## Decision

**Two times.** What the owner did, with no answer yet, reminds after 1 minute (`REQUEST_REMIND_AFTER`): a message, a new task, a Slack message, an answer, a Start, a tap on Grill, Visual or Prototype. Everything else reminds after 10 (`REMIND_AFTER`). A wait still wakes the session at once as it becomes owed, whichever it is.

- The minute lasts until the owner is answered: words, until their message is; a tap, until the orchestrator writes on the task. A new task answered and not yet sorted goes to 10, and so does one an agent filed.
- Nothing reminds while the session's turn goes on, or in the minute after it ends. With no record of the turn, the reminder goes as if it were over.
- Once one wait is due, the reminder names every wait owed, and each counts from it again.
- The 10 minutes are also when a wait reads orange, when a step the board could take becomes the orchestrator's, and when a quiet run is stale ([a run with no activity for 10 minutes is stale](2026-12-24-1323-a-run-with-no-activity-for-10-minutes-is-stale-its-process-alive-or-not.md)). Red stays at 30.

**Nothing is listed as owed that isn't.** `wait-owed.mjs` alone decides whose a task's wait is: the orchestrator's, or another's while a live agent, a hold the board lifts by itself (a usage pause, the hub's pause, a busy Mac) or a block has it. Another's wait wakes and reminds nobody, and it is owed from the moment that ends. Each kind's row in `WAIT_KINDS` says who else can have it (`holds`).

**Leaving something on purpose is a block.** `item set --blocked-until "<what ends it>"` takes off the list every wait that was open when it was set, but for one that someone waits on an answer to. The board stores when it was set (`blocked_until_at`), so a wait that opens under it is still news. A block on another task takes off only the waits whose row says so: an agent's result is worth reading whatever the task waits for.

**The daily look, `board.mjs waits history` and the last-word log go**, with `waits-audit.mjs`, the stored `day` and `data/limbo-waits*.jsonl`, whose files a migration deletes. The waits log stays, each wait's open and clear in `data/waits-history-<day>.jsonl`, for whoever needs to look.

## What ends each wait, and who else can have it

A pause of the task's own build holds every wait below marked "pause". "Left" is a `--blocked-until` set once the wait was open.

| Wait | What ends it | Who else can have it |
| --- | --- | --- |
| intake | the task is sorted, or folded into another | nobody |
| reply | the message is answered | nobody |
| slack | a reply, or a no-reply mark | nobody |
| answer | the reply to the answers; an old one, any line | nobody |
| staging | set ready, or another phase | nobody |
| brief | the brief is written | nobody; one no tap asked for: pause, left |
| grill, prototype | its brief is written, or its planner runs | nobody |
| pr-comment | answered or skipped | nobody |
| ask | the ask is answered or deferred | pause, left |
| investigate | a line of the orchestrator's on the task | a planner or reader running on it; pause, left |
| unplanned | a brief, a planner, a question or another phase | a block; pause, left |
| unasked | a question, a planner of that kind, or another phase | pause, left |
| visual | a page is placed, or a newer visual agent starts | pause, left |
| run | the run is answered, or a newer brief is written | pause, left |
| script | a line of the orchestrator's | pause, left |
| refused | the build starts | a block; pause, left |
| build-failed | a line of the orchestrator's, or a newer build | pause, left |
| resuming | the board takes the resume | a block, a hold on the launch; pause, left |
| unblocked | a line of the orchestrator's, or its builder starts | a block, a hold on the restart; pause, left |
| unowned | a builder starts, or a Next is set | a block, a hold on the restart, and the board for the 10 minutes it has to restart it; pause, left |
| stale | activity, or the run ends | a hold on the restart; a block, but for a planner's; pause, left |
| calls, checking | verified and landed | a block, a build sent back, a hold on that launch; the board while it checks or lands; pause, left |
| land-fix | the fix run starts | a block; the board, for the 10 minutes it has to start it; pause, left |
| launch | the launch is made | the board for 10 minutes, and any hold on it |
| passed-over | the pull takes the task | the pull, which opens it only once it has skipped the task for 10 minutes; a block, a pause or a full board |
| summary | the bell's summary is written | nobody: it opens once the task is idle |
| tests | `test answer`, or the run ends | nobody |
| turn | the entry leaves the line | nobody; it wakes once and never reminds |
| triage | the reply to the night's event | nobody |
| pr-review, review-failed | the review is recorded | nobody |
| slack-question | `slack answer`, `slack task` or `slack skip` | nobody |

The rows that could stay listed with nothing to do, now fixed:

- **unowned** woke the orchestrator for a task the board was about to restart. It is the board's until 10 minutes pass with nothing holding the restart.
- **calls, checking, stale and unblocked** stayed owed beside a build the orchestrator had just sent back. The build's own `resuming` wait speaks for it.
- **investigate** was owed while a planner or reader was still at work on the task.
- **refused** and **build-failed** ignored a block or a pause.

## Rejected

- A snooze. It hides a wait for a time, and nothing says why or what would end it. A block says both.
- Letting any block hide every wait. A task blocked by another for a week would hide its reader's report for that week.
- Keeping the hour for a picked-up wait. It was there for waits rightly left, which are off the list now.

## Known limits

- The board checks once a minute, so a reminder comes up to a minute late.
- `slack-question`, a message from a reviewer with no task, stays at 10 minutes: it isn't the owner's.
