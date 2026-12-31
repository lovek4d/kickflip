# One Build button carries a task's build

Amended by [one heavy job runs at a time on the host](2026-12-24-0130-one-heavy-job-runs-at-a-time-on-the-host.md): a tap no longer always starts the build at once; it goes next in the host's line, and the button reads Waiting… until then.

Amended by [a busy host holds only builder agents and heavy work](2026-12-29-0510-a-busy-host-holds-only-builder-agents-and-heavy-work.md): a Build waits for a busy host too.

Amended 2026-12-31 (lovek4d/kickflip#2275): a build that waits its turn is blue, main's too, and orange only once it
builds. The owner: "Waiting build buttons should be blue, orange only when actually building". Blue is something to know
about, and orange is work under way, which a waiting build is not yet.

Amended by [a Kill names the build it was tapped on](2026-12-31-1611-a-kill-names-the-build-it-was-tapped-on.md).

Superseded in part by [any number of builds can be up at once](2026-12-30-2218-any-number-of-builds-can-be-up-at-once.md): Maximum parallel builds is gone, so no Build is refused for how many are up.

Amended by [the base branch's build has a task's Build button and sheet](2026-12-30-2240-the-base-branchs-build-has-a-tasks-button-and-sheet.md): main's bar has this button and sheet too, and its output is read at the key `main`.

The owner, 12/23: "Serve button should become build, and drop the base and link. Thinking of moving the entire
lifecycle to the button" (lovek4d/kickflip#1905).

A task's build had a button (Serve, Retry or Kill), a badge on the closed task (Serving…, Visit, Visit (stale), Serve
failed) and a link in the open task's details, each saying part of the same state. Serve and Kill both asked first, a
busy host asked again, and a failed build showed its reason only in the thread, waking nobody.

This supersedes in part [a task serves only on its button](2026-12-21-1655-a-task-serves-only-on-its-button.md) (the
button's words and forms, its confirm, the badge and the busy host's question),
[a card's serve stays up while its worktree does](2026-11-12-0112-a-card-serve-stays-up-while-its-worktree-does.md) (the
Kill button and the busy host's question) and
[a card's external links share the last details line](2026-10-30-2008-a-cards-external-links-share-the-last-details-line.md)
(Visit and Install leave that line). What starts a build, how long it stays up and how it restarts are as they were.

## Decision

- **One button, web and app.** Build while there is nothing out, and only with a build script and changes on the branch.
  Orange Building… with a spinner while it builds. Green Built once it is up. Red Build once it failed. The badge and the
  link go. Main's bar keeps its own.
- **Build starts on the tap.** Nothing asks first, a busy host included. Maximum parallel builds still refuses one past
  it, with a dialog naming the limit.
- **Any other state opens the build sheet.** It is a standard sheet with the run's output, read again every two seconds
  while it builds, following its end until the reader scrolls up. Under it, two halves: Kill, or Rebuild in its place
  after a failure, on the left; Visit or Install on the right, disabled until the build is up. Only Kill asks. Once
  killed, the sheet closes and the button reads Build.
- **Superseded in part by [a stale build's buttons are gray](2026-12-23-1037-a-stale-builds-buttons-are-gray.md) and
  [a stale build rebuilds in one tap, and an untested one says so](2026-12-24-0805-a-stale-build-rebuilds-in-one-tap.md).**
- **Newer commits are a line in the sheet**, "Newer commits on the branch: Kill, then Build to rebuild." The button stays
  green: what it opens still works.
- **Kill ends an app's build too.** A finished app build has no process to stop, so Kill takes the install link off the
  task and forgets the run. While it builds, Kill stops the script and drops any link from an earlier build.
- **A failed build waits on the orchestrator.** The thread line reads "Build failed (exit N)" with its reason, web and
  app, and the task holds a `build-failed` wait from when it failed. It wakes the orchestrator at once, whoever holds the
  task, a stalled one included. It ends when the orchestrator writes on the task, by the actor its line stores, or
  replies there, or when a newer build starts. The hub's own lines never end it. It is read from the run in
  `data/try.json`, never from the line's words.
- **A port left answering after a Kill is its own line**, `port-left`. It is no failed build and opens no wait.
- **The output is read by task.** `GET /api/try/log?key=<file>/<id>` answers for a task on that board alone and takes no
  path. Its file is named by the whole key, `data/try/<file>__<id>.log`: the id alone let two item files' tasks, or a
  task named main, share one.
- **The owner reads build everywhere**: tooltips, "Build started", "Build killed", Maximum parallel builds and the hub's
  refusals. Code names and stored keys (`serves`, `served`, `data/try.json`) stay, and old thread lines keep the words
  they were stored with.

## Consequences

- The closed task no longer says a build is up; opening the task shows it.
- Output written before this change sits under the old file name, so a build already up then shows none until its next.
- A hub restart forgets a website task's failed build, as before, and its red button and its wait go with it.
