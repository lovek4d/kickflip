# A task serves only on its button

Superseded in part by [one Build button carries a task's build](2026-12-23-0345-one-build-button-carries-a-tasks-build.md): the button reads Build, asks nothing on a busy host and opens the build sheet, and the badge is gone.

The owner, 12/21: "throw out auto serve, serve on button only" (lovek4d/kickflip#1814).

Auto serve, the `auto_build` setting, built or served every task with changes after each new head. It is gone. This
supersedes in part [only the owner or Auto-build starts a card run](2026-11-02-1806-only-the-owner-or-auto-build-starts-a-card-run.md),
[every hub limit takes the same turns](2026-11-19-0800-every-hub-limit-takes-the-same-turns.md),
[a card's serve stays up while its worktree does](2026-11-12-0112-a-card-serve-stays-up-while-its-worktree-does.md),
[the Auto settings are hub defaults a board can override](2026-11-22-0130-the-auto-settings-are-hub-defaults-a-board-can-override.md)
and [the Autonomous switches are one permissions seam](2026-12-12-1107-the-autonomous-switches-are-one-permissions-seam.md),
and supersedes [a killed serve offers Serve with Auto-build on](2026-12-10-0604-a-killed-serve-offers-serve-with-auto-build-on.md)
and [a bumped card's serve goes first too](2026-11-19-1300-a-bumped-cards-serve-goes-first.md).

## Decision

- **One starter.** A task's run starts from the owner's Serve, Build or Retry, or from a session carrying out their
  words with `build <key> --asked`. The hub's tick (`hub/try.mjs`) still refreshes each task's head, changes and
  script, and starts nothing for a new head.
- **A serve the owner started stays up as before.** It serves again after a hub restart, and up to three times in ten
  minutes after an exit. An app build the restart interrupted starts again.
- **Main still builds after every merge.** That is main's own build and was never Auto serve's.
- **The button follows the run alone.** Serve shows whenever the task has a build script and changes and none of its
  serves is running or up. A website's running or ready serve shows Kill, also when the branch has newer commits, and
  an app's current or running build shows the button disabled with its reason. The `killed` mark in `data/try.json`
  kept Auto serve off a killed task and had no other reader, so it goes.
- **No serve waits for a slot.** Only Auto serve queued serves, so Maximum parallel serves takes no turns and reads no
  bump: a Serve past it is refused, and a busy host asks. `shared/turns.mjs` still orders builds and lands.
- **The key goes from storage.** Two migrations drop `auto_build`, from settings.json's `boardDefaults` and from each
  board.json. No code reads it, and a save that names it is refused as any unknown setting is.

## Consequences

- A board that had Auto serve on serves a task only once the owner taps Serve; the serves already up stay up.
- A website task whose branch moved past its serve reads "Visit (stale) ↗". Serving the new head takes Kill, then Serve.
