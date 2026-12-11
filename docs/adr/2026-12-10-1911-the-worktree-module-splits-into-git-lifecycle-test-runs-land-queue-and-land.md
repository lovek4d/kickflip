# The worktree module splits into git, lifecycle, test runs, land queue and land

Status: accepted

`board/worktree.mjs` held five concepts in one 74 KB file, past the 48 KB a source file may reach
([Size ceilings merge by their minimum](2026-12-10-1100-size-ceilings-merge-by-their-minimum.md)), so a fix that
needed one more line in it had no room. Moving one cluster out at a time would buy bytes but keep the rest tangled.
It splits by concept instead, each module with its own callers:

- `board/git.mjs`: `git` and `gitAsync`, the git runner everything else uses.
- `board/worktree.mjs`: a build's worktree lifecycle: `makeWorktree` and its staging, `boardWorktree`,
  `helperWorktree`, `prWorktree`, `mergeHelper`, `removeClosedWorktree`, `builderRepo`, `branchName`, `boardBranch`,
  `worktreePath`, `worktreesDir`, `skillRepo`, and `testedRef`.
- `board/test-runs.mjs`: running a worktree's tests: `nodeTests`, `repoRun`, `affectedRun`, `failingOnBase`,
  `onCheckout`, `untilHostEases`, `landTurn`, `passTests`, `killGroup`, `testArgs`, `testConcurrency`, `LAND_LOG`.
  `passTests` serves a hand-back (`finish.mjs`) and `board.mjs test` as well as a land, and the nightly suite takes
  `landTurn`, `onCheckout` and `untilHostEases`, so the test policy is its own module rather than part of land.
- `board/land-queue.mjs`: the host's land lock, land queue and test slots: `holdingLandLock`, `holdingTestSlot`,
  `queuedAsks`, `moveQueuedLand`, `landQueue`, `landLock`, `clearStoppedAsks`, `untilGone`, `alive`, `kickflipDir`. It
  needs only the file system and the hub's turns.
- `board/land.mjs`: a land itself: `landInTurn`, `land`, `markTested`, `testedAsIs`, and the squash, upstream merge,
  prepare and fast-forward steps.

Only `land.mjs` imports the other three; none of them imports it, and none imports another but `git.mjs`. Callers
import from the module that holds what they use, with no re-export from `worktree.mjs`.

`testedRef` stays with the lifecycle, though only lands mark and read the tested ref: `removeClosedWorktree` deletes
it with the branch, and `land()` calls `removeClosedWorktree`, so putting `testedRef` in `land.mjs` would make
`worktree.mjs` and `land.mjs` import each other.

`worktree.mjs` and `test-runs.mjs` each keep a local `lives` pid check, as `land-queue.mjs` exports `alive`; neither
imports the queue for one line.
