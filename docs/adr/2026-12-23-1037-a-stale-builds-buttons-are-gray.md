# A stale build's buttons are gray

The owner, 12/23: "Stale built button should go gray as Built and opening it should show “Visit (stale)” in gray", and
on the first drawing of it: "make the visit/install button truly gray like the built button is" (lovek4d/kickflip#1925).

This supersedes in part [one Build button carries a task's build](2026-12-23-0345-one-build-button-carries-a-tasks-build.md):
a stale build no longer looks like a fresh one.

Superseded in part by [a stale build rebuilds in one tap, and an untested one says so](2026-12-24-0805-a-stale-build-rebuilds-in-one-tap.md):
Rebuild sits between Kill and the link.

## Decision

- **Stale is a build that is up while the branch has newer commits.** The task's button turns solid gray and still reads
  Built. In its sheet the link turns the same gray and reads "Visit (stale)", or "Install (stale)" for an app.
- **It still works.** Both open what they opened before, at full strength, so neither reads as the disabled button of a
  build that is running. Kill stays outlined at the left, and the "Newer commits" line stays above.
- **One rule paints it.** The link takes the task button's classes, `build-button tone-quiet`, which the Can't tell
  button shares; only that one is `aria-disabled`.
