# One launch attempt decides what a start that didn't launch leaves

Status: accepted, 2026-12-23 (lovek4d/kickflip#1912). Extends [a board-launched run lives in one runs module](2026-11-17-2345-a-board-launched-run-lives-in-one-runs-module.md) and [an agent a failed read kept from launching stays due](2026-12-23-0157-an-agent-a-failed-read-kept-from-launching-stays-due.md). Keeps [a launch takes its cause under the claim it won](2026-12-02-1510-a-launch-takes-its-cause-under-the-claim-it-won.md).

## Context

Each launch pass had its own answer to "what if it couldn't start?", and the same gap was fixed one kind at a time (#1344, #1474, #1906, #1909). A test of every kind against every outcome, run on the old passes, still found:

- When a step after the spawn failed, the agent ran on while its record was closed or its task went back to Todo.
- A failed relaunch wrote its red line again every minute.
- A resume that a failed read stopped wrote a red line, where every other kind says nothing.
- An agent beside the work and a helper ignored a claim held elsewhere, so nothing brought in the next check.
- A fix or rebase run whose start a hold refused, because the hold began just after the pass had looked, was recorded as handled and lost until its PR changed.

## Decision

`board/launch-attempt.mjs` `attemptLaunch` tries a launch once and decides what the try leaves, for every kind but a land.

| Outcome | Still due | On the task |
|---|---|---|
| launched | no | the kind's own line, if it has one |
| ended: a stop or a close came first | no | nothing, the stop has said so |
| held: a hold began meanwhile | yes, once it lifts | the hold's line |
| claimed elsewhere | yes | nothing |
| a failed read | yes | nothing |
| the agent runs, a later step failed | its process is taken up | nothing |
| the start failed with an error that isn't a refusal | yes | nothing; the server's log has it |
| refused: its start said no | no | the kind's line |
| failed: its agent couldn't launch | by kind | the kind's line, once |

"Still due" means that what it launches from is kept and the minute's check looks again. Each kind gives only how it opens, launches and is saved, what keeps it due, and its lines.

## Differences kept on purpose

- **A build opens its record before it takes its claim.** Under the claim, a refused tap would leave nothing due. A build still due is tracked with no process, and the minute's relaunch makes the launch. A fix run and a restart do the same.
- **An agent beside the work and a helper open first too.** Each has a claim of its own name, and an open record that was never launched is itself due.
- **A resume and a relaunch are tried again when they fail; the others are given up.** The build's work exists and only its agent is missing. The line is written once for each run until it launches. A resume waits a minute, since putting its cause back brings in a pass at once.
- **What giving up means.** A build goes back to Todo. A planner's or helper's record closes. A fix run's record closes and its task stays In Review. A rebase run keeps its record open and reads stopped, which waits on the orchestrator.
- **A refused fix or rebase run counts as handled** until its PR changes, or it would refuse on every pass.
- **A refused restart writes no line.** The task already waits on the orchestrator as one nothing builds.
- **A relaunch still due doesn't spend the build's one relaunch.**
- **Lands stay in `land-pass.mjs`.** `landStep` already decides their next step from the stored land.

## Considered

- **Taking every claim before the record opens.** One order is simpler, but it loses the refused tap.
- **Giving up a start whose error isn't a refusal.** Such an error is a bug, and the launch would be lost with it. Throwing it on, as before, stopped every other launch of that pass.
