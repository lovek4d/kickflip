# A due launch is the board's until it fails, and the failure is stored

2026-12-24

Amends:

- [A wait on a launch a hold keeps is the board's until the hold ends](2026-12-24-1221-a-wait-on-a-launch-a-hold-keeps-is-the-boards.md): no wait is timed from a hold's end, and `RESUME_GRACE`, `heldRestarts` and the waits list's `heldUntil` are gone.
- [A step the board doesn't take in 15 minutes is the orchestrator's](2026-12-23-1900-a-step-the-board-doesnt-take-in-15-minutes-is-the-orchestrators.md): a marked resume and a stuck task's restart are among the launches that get a `launch` wait.
- [One way to stop everything a run started](2026-12-24-1210-one-way-to-stop-everything-a-run-started.md): what a handed-back build left running is stopped when its resume needs it gone.
- [A prototype request waits for its prototype](2026-11-04-2130-a-prototype-request-waits-for-its-prototype.md): a request whose agent is due to launch is not raised as overdue.

## Context

Three builds sent back while the Mac was busy were reported as never started, seconds before the board began launching them. The `resuming` wait compared two facts read at different times: how old the resume was, and whether a hold stood now. Between the hold's end and the launch pass, neither said the board had it.

The owner: "how can we make this more atomic to prevent this from happening?"

The same day the same reminder was right. A finished builder's process stayed up for 20 minutes, kept there by a loop it had left in the background. It held the build's launch claim, so the resume waited on it, and only the 5-minute reminder showed that.

## Decision

- **A due launch is the board's from when it is asked for until a try at it fails.** The pass that tries writes how it ended on the request, in the edit that takes or gives back the request: a start clears it, a hold or a refused claim leaves it as it was, and a failure adds `failed {at, error}`. The request is a rerun mark, a pause or a tracked build's entry in `headless-builders.json`.
- **`resuming` opens on a stored failure, at once, with the error in its Next.** `at` is the first failure's, so one retried each minute opens one wait. A new `builder resume` drops the failure: the board has it again.
- **While such a launch is due, the task's other waits a start would end are the board's**, held or not (`launch-holds.mjs buildStarts`).
- **A launch nothing holds that is still due after 10 minutes is the orchestrator's**, by the `launch` wait: a pass that never runs, a claim that is never freed, and a resume marked on a task out of In Progress, which no pass takes.
- **The board ends a finished run its resume waits on** (`earlier-run.mjs`): one that has handed back, whose log ends on its result, a minute after both, with everything it started. The resume launches in the same pass. A run is left alone while a land or hand-back runs under it.
- **One that handed back and still writes is left**, and the rerun mark names it (`waits_on`), which the 10-minute wait then says.
- **Nothing opens in an earlier run's place while it may still run.** A new build for one with no session to resume opens its record under the launch claim, so the old record, with its process, stays until that process is gone.
- **`builder stop` and `item stall` with a resume waiting end the earlier run too, before the mark comes off**, and say which they ended. When `ps` gives no answer they stop nothing and say so, and the mark stays, so a second try finds the same run.
- **A prototype's launch is the board's once its brief is written**, or a hold queued it, so `prototype-overdue` leaves it out for as long as that lasts. A start that fails says so at once (`planner-failed`) and takes the brief off the task, so a question still waiting on its prototype is raised again.

## Rejected

- Counting from when the hold ended: still a guess from a clock, and wrong for the last of several held builds.
- A failure kept only in the audit log or the thread: the waits would have to read it back from text.

## Known limits

- A stuck task's restart that is refused has no request to keep the failure on, so it is said after 10 minutes, by the `unowned` or `launch` wait. One that fails to launch goes back to Todo with its reason at once.
- A Codex run's log has no result event, so one that stays up is reported, not ended.
- A paused build whose process stays up after it stopped is reported after 10 minutes, not ended.

Amended by [a builder that comes up ends a failed land](2026-12-31-0010-a-builder-that-comes-up-ends-a-failed-land.md): a run that handed back is ended at once, a Codex one too, whether it still writes or not.
