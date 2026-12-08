# New board is the clone, and the board opens after it

This supersedes [a new board opens empty while its orchestrator starts](2026-11-17-0254-a-new-board-opens-empty-while-its-orchestrator-starts.md) and [a new board shows its start steps and live clone progress](2026-11-04-1914-a-new-board-shows-its-start-steps-and-clone-progress.md), and ends [landing it lasts until the board listens](2026-11-04-2030-landing-it-lasts-until-the-board-listens.md) for a New board. A New board was a Starting row through three steps, cloning, starting orchestrator and landing it. Then a start banner covered the open board until the session joined, and a sheet said when the join failed. The owner picked "Dot only": New board is the clone, and the rest is any board's restart.

## The hub makes the board once the clone is ready

The Starting record lives only while the clone runs (`new-board.mjs startingRecord`, phase `cloning`). Once the clone is ready, `openBoard` makes the board the way bare `kickflip join` does for a folder. In one manifest write it:

- puts the board's files in `sites/<route>` (`board-site.mjs boardFiles`, with the record's tickets) on a free port;
- copies the record's repo, branch and description onto the site, with `local` for a folder;
- sets the owner's `repo` to the folder the orchestrator works in;
- deletes the Starting record.

The hub reconciles at once (`opened`), so the board is served and opens in the sidebar.

`boardFiles` names the board server by `storedPath`. The hub and a session that runs kickflip through its link then write the same command, so the session's join never restarts the server.

## Onboarding tasks go straight into Todo

The board's item file starts with its onboarding tasks (`board/onboarding.mjs onboardingItems`). Before, they were asks that waited on triage. Each task is in Todo, phase grilling, owing a grill brief. Its notes open with its title and "Filed by the hub as it made this board". The orchestrator writes each grill's brief once it is up, as for any card owing one. `kickflip join` making a board in a folder files them the same way.

## The orchestrator boots behind the open board

`startOrchestrator` then starts the session in the clone (`sessions.mjs startSession`). It records the session as the site's owner unless another session has joined first. If this session joined first, its record keeps its `since` and gains the label. The start prompt is `/kickflip board '<name>'` plus `STARTED_LINE`, which tells the session to skip doctor, since kickflip itself started it. The description is on the site already, so the prompt carries no `--description`. The line lives in the prompt and not in SKILL.md, which is at its word cap. The join before the watcher stays: it prints the watcher command.

The board says nothing while the orchestrator boots, and only the sidebar dot tells:

- **Starting.** `boards.mjs listenState` reads `starting` while the owner's session runs and the board has never had a watcher (no `data/watcher.json`). The handshake sets the watcher cursor, so the cursor can't tell this; the watcher file can. `home.mjs siteStatus` draws an orange "starting" dot. The board's watcher check reads starting, and its header says nothing of listening (`domain.mjs withHub`). The deaf push skips it, and its events link reads ok.
- **Normal.** Once the watcher runs, the board reads listening.
- **Not listening.** The restart path is the same as for any board (`sessions.mjs checkSessions`). A session idle and not listening for 2 minutes is restarted, and a restart that doesn't come back pushes 5 minutes later. That push sets `pushed_at`, so the board reads deaf: a red "not listening". A restarted session still has no watcher file, so the dot stays orange through the restart.

A spawn that fails writes a `session-start` entry in the board's audit log. The board then has no session, so it reads not listening, and the hub's Restart can't restart it, since there is no session to resume. A single orchestrator-start flow, and the boot-time audit, are left to a later task.

## What goes

- The starting and landing steps and their captions.
- The start banner over the open board.
- The failed-join sheet and "landing it".
- The served Starting site (`servedSites`, `startingAt`, `serveStart`).
- The join's takeover of it and the join copying the record's repo, branch and tickets.

The Starting row's bar is one section, cloning with its percent. A failed clone keeps its row in red with Retry and Dismiss. Retry clones again from the record into the current clone home. Courses and `kickflip start` keep their Starting records, with sessions, `joined_at` and `settleStarts`.
