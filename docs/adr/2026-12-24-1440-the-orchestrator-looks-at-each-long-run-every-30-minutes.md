# The orchestrator looks at each long run every 30 minutes

lovek4d/kickflip#1998, 2026-12-24.

Amended by [a quiet run is asked about at 30 minutes, then hourly once left](2026-12-31-0355-a-quiet-run-is-asked-about-at-30-minutes-then-hourly-once-left.md): a look passes by a run quiet for 10 minutes, and leaving a quiet run counts as its look.

## Context

A run with no activity for 10 minutes is stale ([a run with no activity for 10 minutes is stale, its process alive or not](2026-12-24-1323-a-run-with-no-activity-for-10-minutes-is-stale-its-process-alive-or-not.md)), which catches one that is stuck. Nothing catches one that is busy and getting nowhere: the same tests failing again and again, or an edit made and undone.

The owner asked whether the orchestrator should be woken every 15 or 30 minutes on a running agent "just to make sure it's not thrashing or stuck, no action needed just a ping".

Of 523 builder runs in the 10 days before, the median took 9 minutes, 144 went past 30 and 90 past an hour. A look every 30 minutes comes to about 32 a day, planners included, and every 15 minutes to about 78.

## Decision

**A `look` wait, 30 minutes after a run's launch and then 30 after each look** (`board/run-looks.mjs`). It covers every kind of run: a builder, a planner, a reader, a visual agent, a skill, a helper and a lander. All the runs due at one check make one wake, a line per task.

**It says what the run did since the last look, from stored records alone:** how long it has gone, its newest status line, its worktree's new commits and changed files, and its task's test runs with each one's result. The results are the `test` and `failed` fields of the task's thread lines. Those lines are written on the task's newest build whichever agent ran the tests, so a look tells the runs as the task's and never as one agent's. The commits leave out the base's own, which a rebase takes in. The log's words are never read; the line names the log for the orchestrator to read.

**It wakes once and asks for nothing.** The kind is `once`, so it is never reminded of, and it ends once the session has woken since it opened. Leaving the run be is an answer. A run that ends first leaves the look, whatever else then runs on its task, and a look with no run left is gone. For a run going in circles, the line gives the ways to change or stop it, and asks for a line in its thread.

**The owner sees nothing.** The wait is `hidden`: the board's Waits neither lists nor counts it.

**No look while the board knows what the run waits on**, or already asks about it: a command of its task's in the Mac's line, its land or hand-back, a pause or a hold, its own ask, a helper it waits for, or a stale or stalled task. One due in that time comes as soon as it ends.

**A run counts from its latest launch** (its record's `session.at`), so a build brought back hours later is not due at once. When it was last looked at is on its record (`looked_at`), written only once the list that holds the look is stored, so a check that fails partway leaves the run due.

## Rejected

- An event in place of a wait. The hub starts a sleeping orchestrator for a wait, not for an event, and a long build is just when the orchestrator may be asleep.
- A look every 15 minutes: over twice the wakes, for runs of which half end in 9 minutes.
- Deciding in code that a run goes in circles. The counts tell a look what to read; whether five failing runs are progress is a judgment.

## Whether it is worth its tokens

Not known yet. Each look is kept in `data/waits-history-<day>.jsonl` as it opens and as it clears, with its task and time, and each `builder resume` and `builder stop` is in the audit log. Counting the looks followed by one of those on the same task before its next look says how many led to anything.

## Known limits

- A command in the Mac's line holds back a look at every run of its task, since the line knows the task and not which agent asked.
- Only test runs through the board's `test` command are counted. A test run started any other way is in the log alone.
- A rebase gives the run's own commits a new time, so the next look counts them again.
