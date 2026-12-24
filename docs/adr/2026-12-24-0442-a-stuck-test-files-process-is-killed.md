# A stuck test file's process is killed

Status: accepted (lovek4d/kickflip#1984), amended by [A test file the runner kills ends with what it started](2026-12-24-1237-a-test-file-the-runner-kills-ends-with-what-it-started.md) (lovek4d/kickflip#2000)

Amends:

- [A test file still running past its limit fails by name](2026-11-19-2330-a-test-file-still-running-past-its-limit-fails-by-name.md):
  the file's process kills itself where it exited 1, and a file whose own code is blocked is ended by the run.
- [Test limits count from the last finished test](2026-12-01-1240-test-limits-count-from-the-last-finished-test.md): a
  file with a timed-out test has a minute, not ten, once no test of it is running.

## Context

A land's tests sat 17 minutes after every other file was done, and were stopped by hand. One test read a named pipe whose
end of file macOS never delivered, on a Mac at load 44. The per-test limit failed the test, but the file never ended:
node's exit waits for each thread of the process, and one was blocked in that read. The file's own limit ended it with
`process.exit`, which waits for the same thread.

## Decision

- **A test file's process ends itself with SIGKILL**, which waits for no thread, after writing what held it. It first
  kills the processes under it, since one that inherited its output keeps the runner waiting for that output to close.
- **A timed-out test leaves the file one minute.** What the test waited on is still there and holds the file open. The
  minute counts only while no test of the file is running, so its later tests still run.
- **The runner's process kills a file that can't end itself**, as one whose own code is blocked has no timer that fires.
  It does so once nothing has come from the file, a finished test included, for the file's limit and a minute more, 11
  minutes. The words go into the file's own stderr, so the failure is reported like any other of the file's. It lives in
  board/test-file-times.cjs, which already watches each file's process from the runner.
- **One file is killed by pid, not with `stopAll`** ([one way to stop everything a run started](2026-12-24-1210-one-way-to-stop-everything-a-run-started.md)):
  a test file shares its run's process group, which `stopAll` would stop whole.

## Consequences

- A blocked read ends its file a minute after its test timed out, 6 minutes in all, and the other files' results stand.
- A file's `exit` handlers don't run when it is ended this way. Its temp folder and its headless Chrome go with the run.
- A file that finished with a timed-out test and then takes over a minute between two tests, in a slow hook, loses the
  tests after it. It had failed already.

Considered: one shorter limit for a silent file, set by the run. The run can't tell a file blocked in its own code from one
waiting on something it can name, and the file's own words name the test and what holds it.
