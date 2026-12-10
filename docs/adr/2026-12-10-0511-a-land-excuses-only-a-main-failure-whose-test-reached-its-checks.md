# A land excuses only a main failure whose test reached its checks

Card #1576. [A land failing on main's own test blocks on main's fix](2026-11-17-0519-a-land-failing-on-mains-own-test-blocks-on-mains-fix.md)
lets a land go on when each failing file fails on main the same way, and
[a land excused by main's own failing tests files main's fix](2026-12-10-0100-a-land-excused-by-mains-own-failing-tests-files-mains-fix.md)
left open whether a failure that never got to check anything should excuse it. #1552's lands passed
`shared/typecheck.test.mjs` that way: main failed it because tsc stopped at its setup (no `@types/node` in the
checkout), so the land's own type errors, had there been any, would have gone through unseen. The owner gave the go on
the card.

## Decision

- **A failure before its checks excuses nothing.** `tapFailures` marks a failure `setup` when the runner reports its
  hook failing (`failureType: hookFailed`), its parent's hook failing (`cancelledByParent`), or the file's own exit
  (`exitCode`, the line a file thrown outside any test gets). `nodeTests` answers the failing files holding one as
  `setupFiles`, and `failingOnBase` passes them on.
- In `passTests`, a failing file that is a setup failure in the land's run or on base refuses the land as the change's
  own failure: no excuse, no wait on main's fix. The refusal says which files failed on base before their checks ran.
- **A test whose tool can't run fails outside its tests.** `shared/typecheck.test.mjs` asserts at the top level that
  tsc ran and placed every error in a file, so a tsc that didn't start or stopped at setup fails the file, not a test.
  Another test whose check runs a tool does the same.

## Consequences

- A test failing in its body, by an assertion or an error thrown by the code it checks, still excuses as before.
- While main has a setup failure, every land whose run reaches that file refuses until main's fix lands; the builder
  sees the line naming it.
