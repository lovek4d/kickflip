---
status: accepted
---

# Every temp folder is a run folder the hub sweeps

Amended by [A Chrome ends with the process that started it](2026-12-30-1752-a-chrome-ends-with-the-process-that-started-it.md): the sweep removes folders and ends no Chrome.

Amended by [A run's temp folder and a task's worktree go where they end](2026-12-31-0240-a-runs-temp-folder-and-a-tasks-worktree-go-where-they-end.md): the board removes an agent's folder once its process is gone.

Amended by [What kickflip leaves is checked as the hub starts, with no daily run](2026-12-31-0250-what-kickflip-leaves-is-checked-as-the-hub-starts-with-no-daily-run.md): the hub sweeps only as it starts, and the one-time removal of the old folders is gone.

This replaces the "A test run has its own temp folder" part of [A closed task's worktree goes, and the hub sweeps what is left](2026-11-22-2345-a-closed-tasks-worktree-goes-and-the-hub-sweeps-what-is-left.md).

On 12/20 this Mac's user temp folder held 3,258 entries, 842 MB. Kickflip's own were 172 `kr-` folders of test runs that were killed, about 200 test folders of test files run by hand and killed, and most of about 1,285 `com.google.Chrome.*` folders, which Chrome makes in its temp folder at each launch and leaves when it is killed. Each was removed by the process that made it, so a process killed outright left it for good, among other apps' folders where nothing could tell whose it was.

## Decision

- **One parent, named by process.** Every temp folder kickflip makes is under `~/.claude/kickflip/tmp`, in a run folder `run-<pid>-<six characters>` (`shared/run-dir.mjs`). Its process removes it as it ends. The hub's leftovers sweep, as the hub starts and once a day, ends any headless Chrome left in a run folder whose process is gone and removes the folder (`hub/temp-sweep.mjs`), however the process ended.
- **Who has one.** A node test run and each base checkout have their own, named by the process that started them. A test file run by hand makes one as it loads `shared/temp-dir.mjs`. The rest of the product makes its temp folders in `runDir()`: the run folder the process is in, else one of its own.
- **Chrome.** `startChrome` gives Chrome a run folder as its TMPDIR, so its singleton folder goes with it.
- **Agents.** An agent the board launches has a run folder of its own pid as its TMPDIR, so the Chromes it starts from a shell, and its scratch folders, go with it. A shell names the folder by its own pid and then execs the agent, which keeps the pid.
- **What outlives an agent keeps the host's temp folder.** A detached lander goes on after its agent, whose folder may be swept meanwhile, and a repo's own `.kickflip/test` script runs tools that keep caches in the temp folder between runs. Both get back the TMPDIR from before the agent (`hostTmpEnv`).
- **The old folders go once.** The same sweep removes kickflip's old folders from the user temp folder, matched by their known prefixes and mkdtemp's six characters. It leaves one changed in the last day, or that a live process holds: named in a process's arguments or environment (`ps`), or open in one (`lsof`). A pass that leaves none writes `~/.claude/kickflip/tmp/.user-temp-swept`, and none looks again. A hub under another HOME, a test's or a copy, never looks.

## Consequences

- `TemporaryDirectory.*` (macOS's own name), `com.google.Chrome.*`, `tmp.*` and the profiles agents named themselves stay in the user temp folder: kickflip can't tell that they are its own.
- A pid used again by another process keeps a dead run's folder until a sweep after that process ends.
- An orchestrator's own terminal session isn't launched by the board, so a Chrome it starts from its shell still uses the user temp folder.
- A run folder's path is about as long as the old one, which leaves room under the 104 characters macOS gives a unix socket path, Chrome's among them. A home folder with a long path has less.
- The folders are under the home folder, so Time Machine backs up what it finds there, as it does kickflip's worktrees.
