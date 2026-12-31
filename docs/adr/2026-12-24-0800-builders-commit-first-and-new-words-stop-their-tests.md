# Builders commit first, and new words stop their tests

Status: accepted, 2026-12-24 (lovek4d/kickflip#1955)

## Context

The owner, 12/23: "wondering why the builder is not just passing back the commit to the worktree when it finishes so the build can be marked stale right away, even if it is testing etc (and transparent). and also the workflow should be that if the builder has even more changes submitted to it, it should pick up those changes and build them (cutting off the test etc) before continuing tests etc."

The Build button already shows a commit within one hub tick, whatever the builder is doing. Builders committed nearly last, though: over 398 sessions the middle time from first commit to `builder done` was 0.2 minutes. Words sent to a running builder waited for its command to end, and a test run handed off after 45 seconds went on under the edits the words asked for.

## Decision

- **Commit first.** A builder commits as soon as the change and its tests are written, before the test run or any long check. Each fix is a further commit.
- **New words stop `board test`.** The run watches what its task's build is told (`task-watch.mjs` watchTask, which [the task's close](2026-12-31-1020-a-closing-task-stops-its-tests-and-a-leftover-folder-never-blocks-a-resume.md) ends it by too) and stops once any news comes, one waiting for a busy host included. It ends "stopped: new words arrived, no result" on the thread and in its output. It is no failure: it exits 0 and saves no failure log.
- **Words read meanwhile count too.** A handed-off run goes on while the builder's other commands read the words, so the watch asks what came since the run began, not only what is unread. The stop marks nothing read: the words still reach the builder by its hook or its next board command.
- **Only the build's own worktree.** A helper's run goes on, since the words aren't the helper's.
- **Then change, commit, check once.** The brief and the words' own closing line say so.
- **The landed message is the final one.** An early first commit can describe an approach the build left. The brief has the builder check it. `--body-file` was already the landed commit's detail on a board with no pull requests, and now says so. `--title` was dropped when a build was handed off for its judgment calls; its record now keeps it, and the land uses it unless `builder verified` names another.

## Considered

- **A small-fix mode and a "Ready to build" offer.** With every build committing first, the Build button already offers the commit.
- **Failing the stopped run.** Nothing failed, and a failure would have the builder look for one.

## Consequences

A long shell command, such as an Xcode build or a timed run, still holds words until it ends; lovek4d/kickflip#1948's command is to take the same stop. Until then `builder stop` and `builder resume` cut one off.
