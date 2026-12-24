# A test file the runner kills ends with what it started

Status: accepted (lovek4d/kickflip#2000)

Amends [A stuck test file's process is killed](2026-12-24-0442-a-stuck-test-files-process-is-killed.md), which covers a
file that ends itself and one the run's own watch kills.

## Context

On Node 22, `--test-timeout` limits each test file as a whole as well as each test, so the runner kills a stuck file's
process before the file can end itself. It kills that process alone. A child the file started lives on with the file's
output open, and the run doesn't end until the child does: ten minutes for a `sleep 600`. Node 26 limits only the tests.
GitHub's tests and the release run on Node 22.

## Decision

When the runner kills a test file's process, the processes under it are killed too, with SIGKILL, as when the file ends
itself. board/test-file-times.cjs, which runs in the runner, replaces the `kill` of each test file's process with one
that does this.

## Consequences

- A stuck file ends with what it started on both versions. On Node 22 that is at the per-test limit, with the file named
  and not the test, and without the words saying what held it.
- On Node 22 a file whose tests all pass still fails once it takes longer than the per-test limit in all.
