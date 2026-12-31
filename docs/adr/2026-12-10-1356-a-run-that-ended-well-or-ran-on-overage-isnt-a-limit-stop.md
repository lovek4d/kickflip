# A run that ended well or ran on overage isn't a limit stop, and Keep going covers one that is

A headless builder's run ended with a clean `success` result and had handed its task back, yet the revive pass paused the task "Paused at usage limit" until the five-hour reset, with Keep going on for that same window (lovek4d/kickflip#1480). The run's first `rate_limit_event` read `status: "rejected"`, but with `overageInUse: true`: the account went on on extra usage, and the run finished 37 minutes later. `runLimit` read any rejected event as the stop.

Amended by [the usage limit pauses the orchestrator, and the buffer pauses only the agents](2026-12-25-1145-the-usage-limit-pauses-the-orchestrator-and-the-buffer-only-the-agents.md): overage in use whose `overageStatus` reads rejected is spent, so it is a stop.

Amended by [one rule says what happens to a run that died](2026-12-31-1530-one-rule-says-what-happens-to-a-run-that-died.md): Keep going covers a landing agent's and a rebase run's stop too.

Amends [the pause line reads every headless agent's usage](2026-11-06-1249-the-pause-line-reads-every-headless-agents-usage.md)'s "a run that hits the limit keeps its relaunch":

- **Overage isn't a stop.** A rejected `rate_limit_event` whose `overageInUse` or `isUsingOverage` is true isn't the run stopping at the limit (`shared/run-log.mjs runLimit`).
- **How the run ended wins.** A run whose last `result` event is a clean one (`is_error` false), as a run that handed back ends, isn't usage-limited, whatever earlier events say. A limit stop's result is an error one, or there is none.
- **Keep going covers a real stop.** The revive pass reads a run's stop through `shared/usage-gate.mjs limitStop`: runLimit's reset, unless the hub's Keep going at the line (`keepGoing` without `near`) is for that reset, within the gate's five minutes of drift. A covered stop is an ordinary exit: the build relaunches, spending its one relaunch, as Keep going lets new work start. Spending it bounds the case where the account has no overage left: the second stop hands the task back rather than relaunching each minute.

The other readers of `runLimit` (a run row's limited mark) take the first two rules with it; Keep going only changes what the revive pass does.
