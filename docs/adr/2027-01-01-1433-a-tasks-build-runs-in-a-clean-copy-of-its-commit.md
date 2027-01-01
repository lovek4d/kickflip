# A task's build runs in a clean copy of its commit

Status: accepted (lovek4d/kickflip#2332, owner 1/1: "Yes, a clean copy for each task")

Amends:

- [A board's build script serves or builds each card and main](2026-11-01-1846-a-boards-build-script-serves-or-builds-each-card-and-main.md):
  the worktree a task's script runs in, and is handed, is the task's copy and not its builder's.
- [A build the hub stops starts again after it restarts](2026-11-02-1731-a-build-the-hub-stops-starts-again-after-it-restarts.md):
  it starts again on the commit it was building.
- [A busy Mac stops previews nobody is using](2026-12-31-2209-a-busy-mac-stops-previews-nobody-is-using.md): a visit
  starts a task's preview again on the commit it showed.

## Context

A task's Build ran in the folder its builder was editing. Tapped halfway through an edit, it built the unfinished change
and named it by the last commit. An open web build's pages changed as the builder typed, and the files a build wrote
showed up as changes in the builder's folder.

Builders commit early and edit on, so this grew likelier. Main's builds never had it: they run in checkouts of their own.

## Decision

- **Each built task has one copy**, a detached checkout at `~/.claude/kickflip/try/<route>-tasks/<file>__<id>`, made at
  its first Build. A task nobody builds has none.
- **A Build moves the copy to the worktree's newest commit**, once the task's running build has stopped. One that waits
  its turn takes the newest commit as the turn comes. Main and tasks share the code that makes and moves a checkout
  (`hub/try-copies.mjs`).
- **What keeps later builds quick stays.** The copy keeps its path, the move rewrites only the files that differ, and
  what git ignores, such as `build/` and `node_modules`, is left alone. What git neither tracks nor ignores is removed
  before each build, so no build meets another's leftovers.
- **Its `node_modules` are cloned from the task's worktree**, when the copy is made and again when a lock file at the
  repo's top changed between the two commits. The worktree's match the packages its branch asks for; the repo's own
  folder would lack one the task adds.
- **A build the hub starts again by itself stays on its commit**: after its server exits, a hub restart or a visit to a
  stopped preview. Only a Build takes a newer one.
- **The copy goes when the task is over or its worktree is gone**, on the hub's tick, which also removes what a hub that
  died left. Kill keeps it. A board's rename moves its copies and its delete removes them.

## Consequences

- A file git ignores that a build needs, such as a `.env`, is not in the copy, as it never was in main's checkout.
- The branch's name isn't checked out there: a build script that asks git for it gets `HEAD`.
- A clean checkout of the powerlifter app took 1 to 3 seconds and 8 MB. Its build cache moves from the builder's folder
  to the copy, so it is held once. A whole app build, first or second, wasn't timed.
- An install the builder made and hasn't committed can reach the copy through `node_modules`.

## Considered

- One copy per board, moved between tasks: several web builds can be up at once, and each needs its own files.
- Waiting for a clean folder, or labelling the build as unfinished: both look only once, and the builder can edit at any
  point of a build that runs for minutes or a page that stays up for days.
- Cloning the builder's folder with `cp -c`: it would clone the unfinished edits too.
- Anything new to make builds faster: that is a pass of its own, if the owner asks.
