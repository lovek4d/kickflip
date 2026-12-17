# A Codex build names its worktree's git dir writable

A Codex builder in a worktree could not stage, commit, fetch or rebase. `git add` failed with `cannot create <repo>/.git/worktrees/<key>/index.lock (Operation not permitted)`. The launch already listed the repo's shared `.git` with `--add-dir`, and the worktree's files stayed writable.

Codex keeps a writable root's git metadata read-only. For a worktree, whose `.git` is a file holding `gitdir: <path>`, it resolves that pointer and also keeps the gitdir it names (`.git/worktrees/<key>`) read-only (`default_read_only_subpaths_for_writable_root` in `codex-rs/protocol/src/permissions.rs`). Codex 0.154 builds its macOS seatbelt from independent grants, so the `--add-dir` grant on the shared `.git` still covered the gitdir: a live `codex exec` on 0.154 with the old arguments ran `git add` and `git branch` fine. Newer releases (0.178's permissions.rs, for example) add the resolved gitdirs on macOS as read entries that carve the path out of any broader grant. A grant on the shared `.git` no longer reaches the worktree's own git dir.

Codex skips that carve-out when the policy already has an entry for the exact path (`append_default_read_only_path_if_no_explicit_rule`, and `has_explicit_resolved_path_entry` for the resolved gitdirs). So the Codex adapter in `board/agents.mjs` now gives `--add-dir` the folders that `git rev-parse --git-common-dir --git-dir` names. It passes the shared `.git` for objects and refs, then the worktree's own git dir for its index, HEAD, FETCH_HEAD and logs. In the main checkout the two are the same folder, which is passed once. The git guard (`board/builder-git-guard.mjs`) keeps its rules: it still refuses push and git aimed outside the worktree.

Checked:

- On codex-cli 0.154.0, a live `codex exec --sandbox workspace-write` in a worktree, with the old arguments: staging and branching worked.
- On the same version, `codex sandbox -P :workspace` in the same worktree, which has no grant on the shared `.git`: the seatbelt refused `.git/worktrees/<key>/index.lock` with the issue's error.
- 0.154's permissions.rs has no resolved-gitdir carve-out, and 0.178's has one for macOS.
- The 0.178 behaviour comes from its source, not from a run. Running a downloaded 0.178 binary was refused on this host, so the new arguments are untested on a release that carves.

Considered:

- **The board runs a Codex builder's git steps itself** (stage and commit at `builder done`, fetch and rebase for a land). That would add a second commit path just for Codex. Codex itself offers the exact-path exception, so the launch arguments are enough.
- **A Codex setting that turns off metadata protection.** None exists. `sandbox_workspace_write` only adds writable roots, and every root keeps its protected paths.
- **`danger-full-access`.** It would drop the sandbox entirely, which also confines the builder's writes to its worktree, the site folder and `.git`.

## Its logs, build locks and test priority

The same sandbox refused three more things a board build needs outside the worktree: the priority lift a test step makes on macOS (`setpriority`), writes under `~/.claude/kickflip/logs` (a failed run's saved output), and the build locks under `~/.claude/kickflip/builds/<route>`.

- **Folders.** The adapter's `--add-dir` list also takes the logs folder and the board's builds folder (`codexBoardDirs`), made first, as Codex refuses a folder that doesn't exist. Neither holds git metadata or anything else Codex protects, so no carve-out reaches them.
- **Priority.** A Codex builder launches at the priority its test step would get (Hub settings' Test Suites, not Builders'), and the launch sets `KICKFLIP_TEST_AT_LAUNCH_PRIORITY=1`. A test step that sees it runs bare (`testSuiteArgv`'s `atLaunchPriority`), since a child keeps its launch's priority: a `taskpolicy -b` process's grandchildren report background priority too. Nothing asks whether it is inside a sandbox; the launch states what priority its children already have.
- **Not chosen: the board runs a Codex builder's test step.** Git steps stayed launch arguments above, and so do these, so one rule holds: the launch names what Codex needs, and nothing in the build branches on Codex.
