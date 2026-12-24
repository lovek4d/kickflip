# A test waits for a killed process by an event

Its first point is superseded by [a test takes a value from a whole file, never from a pipe](2026-12-24-0443-a-test-takes-a-value-from-a-whole-file.md) (lovek4d/kickflip#1984).

A SIGKILL is sent at once but the process ends a moment later, so reading its state with `ps` right after the kill can
find it still exiting and fail a land by chance. A test that checks a kill waits for the end itself:

- A process the test didn't spawn holds a fifo's write end, and the test reads that fifo to its end, which comes only
  once every holder has died (board/repo-tests.test.mjs).
- A stop the test calls takes a grace with no end, so it returns only once all it stopped is gone
  (board/runs.test.mjs, board/orchestrator-stops.test.mjs).

A process that survives leaves the test waiting until the runner's limit on a test fails it.
