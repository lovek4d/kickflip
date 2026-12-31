# A board is renamed with its route

Status: accepted (#1332). Amends [init --fork makes a Kickflip Hub board](2026-11-28-2211-init-fork-forks-kickflip-links-it-and-makes-a-kickflip-hub-board.md): the board it joins is titled kickflip.

Amended by [a delete or rename first ends everything of the board's builds](2026-12-31-1025-a-delete-or-rename-first-ends-everything-of-the-boards-builds.md): how the try runs stop, and that none starts meanwhile.

## Context

A route names a board's manifest entry, its folder, its worktrees and much of the hub's state, so a board kept the route it was joined with. The board on kickflip's own checkout should be titled kickflip, at a matching route, with open tabs, pushes and links still working.

## Decision

- **`kickflip rename <old> <new> [--title t]` asks the hub (`POST /_hub/rename-board`),** since only the hub can stop the board's server and try runs. Board Settings can call the same endpoint. `to` equal to the route changes the title alone, in the manifest and board.json.
- **It refuses while a builder of the board is open or a land is queued or landing on the host** (auto-restarts.mjs `restartHeld`), for a session another board records, a taken route, a folder already in the way, a site folder outside the hub's sites folder, and a board whose server the hub doesn't run. The check runs again once the server has stopped, as a build may start until then.
- **Order:** try runs, session and watcher stop; the server stops and no reconcile pass runs until the move is done; the folders move, all or none; the manifest entry takes the new route; worktrees are repaired; the paths and routes in the board's records, other boards' Blocked by and the hub's state files follow; the server and session start under the new route. A step after the manifest's that fails is named in the answer's `left`.
- **`sites/<old>` stays, a relative link to the new folder, and is the one record of the old name** (routes.mjs `currentRoute`). The hub answers `/<old>/…` with a 307, which keeps a write's method and body and which no browser keeps. `--site <old>`, a path a running script holds, and asks and Blocked by that name the old route reach the board through it. A second rename moves every earlier link along.
- **An old name is taken** for a new board, page or course. Its board can rename back to it, and deleting the board frees it.
- **Prompt state isn't carried.** The manifest's write drops a session's prompts and remembered answers when its route changes hands, so the owner is asked again.

## Considered options

- **A `renamed` map in the manifest.** Every path lookup would need it too, and a script already running holds the old path; the link answers both.
- **Keeping folders and renaming only the manifest key.** `--site`, worktrees and Blocked by read the route as a folder name.
- **A permanent redirect.** A browser keeps it, so a name the board takes back would not open.

## Consequences

- The card serves of the board end with the rename; a tap starts them again.
- A builder session from before the rename may not resume in its moved worktree, since Claude Code keeps transcripts by folder; its card then needs a fresh one.
- A question another hub's board has open with this one can't be answered under the new route.
- Logs go on in `logs/<new>.log`; the old file stays.
