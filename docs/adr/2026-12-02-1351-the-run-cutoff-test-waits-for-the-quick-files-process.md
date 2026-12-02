# The run-cutoff test waits for the quick file's process

Amends [cutoffs are decided from numbers and fired by a trigger](2026-11-30-1651-cutoffs-are-decided-from-numbers-and-fired-by-a-trigger.md).

## Context

The run-cutoff test in board/suite-run.test.mjs pulled its cutoff once the hung file had started its child and the quick file's ok line was heard. A cut-off run names as hung every test file whose process `ps` still lists, and a file's ok line can be heard while its process is still exiting. Main's CI run for #1338 failed that way: the quick file was named as hung beside the hung one.

## Decision

- **The test pulls its cutoff once the quick file's process has exited.** The quick file opens a FIFO of its own for writing in its test and never closes it, so the process's exit is what ends the test's read of it. The trigger waits on that read and the ok line.
- **No poll on the pid.** Polling until the pid stops existing is a timer wait, which [the main suite holds no new ones of](2026-11-13-2130-the-main-suite-holds-no-new-timer-waits.md).
- **The runner is unchanged.** A shipped run is cut off only after its limit passes with no test finishing, and names the files whose processes still run then.
