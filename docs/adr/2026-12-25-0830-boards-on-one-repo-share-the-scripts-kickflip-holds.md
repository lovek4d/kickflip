# Boards on one repo share the scripts kickflip holds

A second board on a repo had to write its build and test scripts again, because each board kept kickflip's copies in its own site. The owner chose "one set for each repo", with parameters a board sets for a shared script left to a later task. Amends [a board's scripts live in its repo or in kickflip](2026-11-17-1451-a-boards-scripts-live-in-its-repo-or-in-kickflip.md) (its **Per board**), [onboarding files a task per script missing from both homes](2026-12-04-2345-onboarding-files-a-task-per-script-missing-from-both-homes.md) and [Board Settings turns kickflip's copy of a script off](2026-12-16-1432-board-settings-turns-kickflips-copy-of-a-script-off.md).

- **The home.** kickflip's copy of a script belongs to the repo and lives in `~/.claude/kickflip/repos/.scripts/`, beside the shared copies and outside their git trees, so no pull, clean or commit touches it. `hub/repo-scripts.mjs` `repoScriptsDir` names a repo's folder from the board's site record: `<owner>/<repo>/` for GitHub, `<host>/<path…>/` for another host.
- **A repo with no remote**, or one whose remote is a path on this machine, is keyed by its folder, `.folders/<name>-<hash of its path>/`, as nothing else names it. The folder is the main checkout's, so boards on two linked worktrees, or on a folder inside the repo, share. A repo that moves on disk gets a new key.
- **Boards on the owner's folder share too.** The key is the remote on record, whichever checkout a board works in.
- **One place says where.** `board/build-script.mjs` `scriptsDirOf(site)` answers for every run and every screen. A board with no repo on record has nothing to share by and keeps `<site>/scripts/`.
- **What stays each board's.** Its build target, its test limits and the switch that turns kickflip's copy off, so one board can run the repo's `.kickflip/<name>` while another runs kickflip's.
- **Onboarding** looks in the repo's folder, so a new board on a repo with its scripts files no script task, and takes the one build target there.
- **A save reaches every board on the repo.** It goes through the shared-file edit (`files.mjs` `editText`), so two at once queue. Each board's main is rebuilt on its build script's mtime, as before, so a save of the script in use rebuilds main on each. Board Settings names the other boards beside the script's home, and `script set` prints them.
- **A delete reaches them too.** It is refused while any of those boards' main lacks `.kickflip/<name>`, naming the board, since that board would be left without the script. It clears each board's off for that script.
- **Run release script.** The switch's rule names the release script's path, so a save, delete or switch that moves it moves the rule on every board of the repo (`script-homes.mjs` `keepReleaseSwitch`).
- **Checks.** `buildScriptError` (owner, mode, regular file) applies in the new home unchanged.
- **Moving the old ones.** A hub migration moves each open and closed board's `scripts/`. Of two versions the one changed last is the repo's; each other that differs is kept beside it as `kept-<name>-from-<route>`, which nothing runs and nothing deletes. A board that had no copy of its own runs the shared one from then on.
- **The last board.** Deleting the last board on a repo, open, closed or starting, deletes its scripts, as it deletes the shared copy.
- **The audit log** of the board where a script was saved or deleted has the line; the other boards' logs don't.
- **Installs.** kickflip runs none. A worktree gets its packages from the checkout ([a worktree clones its checkout's node_modules](2026-12-22-1740-a-worktree-clones-its-checkouts-node-modules.md)), so the build task's notes say to install once in the shared copy, and that the script installs in its own worktree alone, only when the packages there don't match the task's lockfile.

`kickflip join` records the origin of a repo on another host as New board does, so such boards share by it. One joined before that has no remote on record and is keyed by its folder.

Considered:
- The scripts inside the shared copy's git tree: rejected, since a clean or a reset could take them and they would show as untracked.
- The scripts in one board's site with the others pointing at it: rejected, since closing or deleting that board would take them from the rest.
- Keeping one set per board and copying them as a board is made: rejected by the owner for one set per repo.

Amended by [A new board files one task for its test and build scripts](2027-01-01-0703-a-new-board-files-one-task-for-its-test-and-build-scripts.md): the task no longer says where to install the repo's shared packages, only that the script installs in its own worktree alone.
