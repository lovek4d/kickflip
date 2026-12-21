# A rebase run typechecks the apps it touched

Status: accepted (lovek4d/kickflip#1809). Amends [The board rebases a conflicting PR with a headless run](2026-11-06-0200-the-board-rebases-a-conflicting-pr-with-a-headless-run.md).

A PR deleted a store module while main gained a new caller of it. The rebase run's rebase was clean, the affected tests never imported the caller, and the pushed branch failed the type check in CI.

## Decision

While a card has `rebase_run`, the hand-back and the finish that pushes run `npm run typecheck` in each app touched, before the tests (board/typecheck-apps.mjs). A failure refuses them as a failing test does.

An app is a folder whose package.json has a `typecheck` script: for each changed file, the nearest one above it. A file with none above it adds no app.

The changed files are those that differ between the rebased HEAD and the commit where the PR's branch, as origin has it, left the base. That takes in what main brought as well as the PR's own, so a module the PR deletes in one app and main newly imports in another is caught.

A failing app is typechecked again on the base commit under the branch, in a checkout of its own. When it fails there too, the run says so and goes on to the tests, and CI still shows it: a main that is already red would otherwise stop every rebase run and push each to fix main's errors inside an unrelated PR. The base can't be typechecked when it has no such script, lacks the app's dependencies, can't find the command, or is killed or cut off; the failure is then the rebase's. Exit codes decide, never the printed errors. That misses a rebase that adds a new error to an app already red on the base.

It is apart from board/test-map.json's `checks`: those are test files of one repo, and this is a script of whichever packages a repo has.

## Consequences

- A repo with no `typecheck` script is unaffected.
- A nested app whose dependencies the worktree lacks is left out with a line saying so, as its tests are ([A land skips a nested package's tests when its dependencies aren't installed](2026-12-10-0915-a-land-skips-a-nested-packages-tests-when-its-dependencies-arent-installed.md)).
- The base checkout links only the root node_modules, so a nested app with node_modules of its own is never excused.
- A land that rebases on a board without pull requests runs no typecheck of its own.
