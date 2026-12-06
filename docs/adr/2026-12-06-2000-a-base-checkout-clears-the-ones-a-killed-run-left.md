# A base checkout clears the ones a killed run left

`onCheckout` (`board/worktree.mjs`) removed its worktree in a `finally`, so a land killed mid base rerun left a detached `kickflip-base-*` worktree in the temp folder and in the repo's worktree list.

- **Decision.** A checkout's folder is named `kickflip-base-<pid>-…`. As a checkout starts, `pruneLeftBaseCheckouts` removes every `kickflip-base-*` worktree of the repo whose process is gone, or that has no pid in its name (an older leftover), then runs `git worktree prune`. A folder whose process is alive stays: another land or the nightly suite may be using it.
- **Why a pid in the name.** Lands and the nightly suite run `onCheckout` at the same time; the name tells a running one's folder from a leftover without a lock file.
