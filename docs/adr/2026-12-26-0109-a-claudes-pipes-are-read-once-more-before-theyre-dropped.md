# A claude's pipes are read once more before they're dropped

Status: accepted (lovek4d/kickflip#2123). Amends [CLI sleeps take their delay from the environment](2026-12-06-0030-cli-sleeps-take-their-delay-from-the-environment.md) (what a settle of 0 reads).

`runClaude` (hub/sessions.mjs) drops claude's pipes `settle` ms after claude exits, since a process claude left behind
can hold them open. Main's tests failed once on GitHub, on a settle of 0 that lost what claude had written.

A claude's exit can be seen before its output is read. When the event loop handles one child's exit, it reaps every child
that has exited, including one that wrote and exited after the loop last looked at the pipes. A settle timer that is
already due by then fires before the loop looks again. That takes a settle of 0, or a loop stalled for the whole settle.

## Decision

The settle timer drops the pipes from a `setImmediate`, which runs after the event loop has next read what waits in them.

## Measured

On Linux (node 22, as CI), before and after:

- hub/run-claude.test.mjs, which forces that order, failed 20 runs of 20 before and none of 20 after. On macOS it passes
  either way, as the output is read first.
- A loop of `runClaude` calls, 32 at once with no added load, lost the output in 1 run of 1000 before and none of 1000
  after.
- With the CPU kept busy, neither that loop nor the settle test in hub/sessions.test.mjs lost any output even before, so
  running them many times shows nothing about the fix.

## Considered

- **A longer settle in the test, or a retry.** It would hide the loss, which the hub's 300 ms only makes rarer.
