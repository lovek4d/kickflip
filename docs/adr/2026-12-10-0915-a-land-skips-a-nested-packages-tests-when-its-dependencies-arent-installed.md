# A land skips a nested package's tests when its dependencies aren't installed

Issue #1244. A land runs every test file when its change reaches no test
([Lands and builders run only the tests a change
affects](2026-11-12-2104-lands-and-builders-run-only-the-tests-a-change-affects.md)), such as a vitest `.test.ts`. Every
test file meant every `.test.mjs` in the repo, nested packages' too, while a worktree links only the root's
node_modules ([A worktree links node_modules to its checkout's](2026-12-09-2140-a-worktree-links-node-modules-to-its-checkouts.md)).
A nested package's tests then failed with ERR_MODULE_NOT_FOUND on dependencies the worktree never installed, failing
a change that didn't touch the package.

## Decision

- **A test in a nested package whose dependencies aren't installed doesn't run** (`affected.mjs`
  `uninstalledPackages`). Its package is the nearest folder above it, below the root, with a package.json; it lacks its
  dependencies when one its `dependencies` or `devDependencies` name is in no node_modules from the package's folder
  up to the root's, the folders Node resolves a bare import from. This holds for every run the selector picks, not
  only the every-file one: such a test can't run in any of them.
- So a package that declares no dependencies runs its tests as before, and so does a workspace package whose
  dependencies are hoisted into the root's node_modules. Checking only for a node_modules beside the package would
  skip both, though their tests can run.
- **The land says so**: `affectedTests` answers `skipped`, the packages a test of the run was left out of, and
  `affectedRun` prints "not testing <package>: its dependencies aren't installed in the worktree" for each before it
  runs. A change inside such a package gets that line rather than a silent pass.
- A file reached only by a skipped test still counts as reached, so a change inside the package doesn't send the
  land to every file.

## Consequences

- A nested package's own tests go unchecked by a land until its dependencies are installed in the worktree; running
  them, or its vitest files, through the package's own runner is not done here.
- The check is by name only: a dependency present at the wrong version still runs its package's tests.
