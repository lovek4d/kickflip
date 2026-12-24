# A test takes a value from a whole file, never from a pipe

Status: accepted (lovek4d/kickflip#1984)

Supersedes [a test waits for a killed process by an event](2026-12-22-0542-a-test-waits-for-a-killed-process-by-an-event.md)
on its first point, a named pipe read to its end. Amends
[the run-cutoff test waits for the quick file's process](2026-12-02-1351-the-run-cutoff-test-waits-for-the-quick-files-process.md),
whose test now waits for the runner's own record that the quick file ended, and
[the main suite holds no new timer waits](2026-11-13-2130-the-main-suite-holds-no-new-timer-waits.md): the waits below
are two helpers that poll.

## Context

Tests took a pid or a go-ahead from a process through a named pipe, and proved a process had died by reading a pipe it
held to its end. On a Mac at load 44 such a read never got its end of file, though no process held the pipe any more. Why
macOS lost it isn't known. The blocked read can't be cancelled, and it kept its test file from ending
([a stuck test file's process is killed](2026-12-24-0442-a-stuck-test-files-process-is-killed.md)).

## Decision

- **A value goes in a file written whole**, under another name first and then renamed, so a reader never sees half of it.
  `shared/test-helpers.mjs` has both sides: `writeWhole` and `written` for the test, `shWrites`, `shAwaits`, `nodeWrites`
  and `nodeReads` for the scripts it starts.
- **A process's end is waited for on the process**: it writes its pid, and `ended(pids)` waits until each is gone. A stop
  the test calls still takes a grace with no end, as before.
- **Both waits poll through `until`**, so a slow host warns and a value that never comes fails its test by name, inside the
  runner's limit.
- A named pipe stays only where a test means to block a process and never waits for the pipe itself.

## Consequences

- A wait takes up to 20 ms longer than an event did.
- A pid could be reused between a process's end and the look at it, which would leave the wait to fail at its limit. It
  can't pass a test wrongly.
