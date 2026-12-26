# Every wait on a command is listed, and the list only shrinks

The first of the two lists below is empty and gone, and a server throws where it would wait: [A server that would wait on a command throws](2026-12-26-1230-a-server-that-would-wait-on-a-command-throws.md). The second list and its test stand.

A board server and the hub each answer everyone from one thread. A command run synchronously holds that thread until it ends, so nobody gets an answer meanwhile. An audit found such commands across the board, the hub and what they share, and new ones came in unnoticed. The owner asked for a test that keeps them out.

## Decision

- **One module holds every synchronous run.** `shared/waiting-command.mjs` exports `spawnAndWait`, `execFileAndWait` and `sleepAndWait`, whose names say they wait. Nothing else uses `spawnSync`, `execFileSync`, `execSync` or `Atomics.wait`, tests, benchmarks and their helpers aside.
- **Each file that waits is held to its count.** `shared/waiting-command.test.mjs` refuses a use in a file that isn't listed, or more uses than the file's count. A file that no longer waits must leave its list, so it can't start again.
- **A helper that runs what its caller hands it counts as the module does.** `git` (`board/git.mjs`), `ghSync`, `runCommand` (`shared/service.mjs`) and `withFileLockSync` hide the wait from the file that calls them, so each use of one is a wait of that file's.
- **There are two lists.** `shared/waiting-ceilings.json` holds the files a board server or the hub may run, and only shrinks. `shared/own-process-waiting-ceilings.json` holds those that run only in a process of their own, such as a lander, the CLI or a test run. A wait there holds up nobody, so a new command may be added to it. A file that runs in both, or might, is in the first.
- **The refusal names the way out**: `gitAsync`, `gh` or node's `execFile`, or the second list.
- **Both lists merge by each file's minimum**, by the driver of [Size ceilings merge by their minimum](2026-12-10-1100-size-ceilings-merge-by-their-minimum.md). So a count raised in the second list on a branch is lost when main changed that list too, and is raised again after the rebase.

A review's check for overlap and the hub's nightly run no longer wait on git. The review's download of the base stops after 30 s. Its answer then says the landed tasks weren't checked, and never that there is no overlap.

## What the test doesn't see

- A wait behind a function of the file's own, or behind an export that always runs the same command, counts once, where it is written. More calls of that function pass.
- Which list a file belongs in is a person's judgment. Following imports can't tell: the server loads `board/land.mjs` and never runs it.

## Considered

- **Refusing synchronous commands in whatever a server imports**: it would name files the server loads and never runs, and miss a wait behind `git()`.
- **One list with a mark on the harmless files**: the merge driver takes a flat list of numbers.
- **Having the module throw in a server**: right once the first list is empty, and until then it would break what still waits.
