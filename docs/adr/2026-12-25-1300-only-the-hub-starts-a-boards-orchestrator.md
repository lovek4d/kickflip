# Only the hub starts a board's orchestrator

Supersedes in part [/kickflip is handoff, page and board](2026-11-15-0014-kickflip-is-handoff-page-and-board.md), on what `/kickflip board` does and on the hub sending it. Amends [the hub joins a board for the orchestrator it starts](2026-12-09-0350-the-hub-joins-a-board-for-the-orchestrator-it-starts.md), on the starts that joined themselves; [kickflip join adds the current repository as a board](2026-11-03-0248-kickflip-join-adds-the-current-repository-as-a-board.md), on its session's start and on imported boards; [a hub export is an allowlisted zip read under the board locks](2026-12-09-1630-a-hub-export-is-an-allowlisted-zip-read-under-the-board-locks.md), on the owner's label and the join line; and [a board copied under another HOME runs inert](2026-12-08-0430-a-board-copied-under-another-home-runs-inert.md), on imported boards.

Any Claude session could make itself a board's orchestrator: `kickflip board <name> --session <id>` made or rejoined the board with that session as its owner, and `--force` took it from the one running. The hub's own starts used the same words, `/kickflip board '<name>'`, so the skill every orchestrator reads had to tell the two apart. `kickflip attach` now opens any board's own orchestrator in a terminal, which was the reason left to join by hand.

The owner: "kickflip attach just attaches to the existing orchestrator. That's not making an orchestrator join a board, is what I'm getting at. I don't think I want to allow just any Claude session to join as the orchestrator for the board. The orchestrator should always be the orchestrator that the board starts."

## Decision

- **Only the hub's start flow records a board's owner** (`hub/sessions.mjs startOrchestrator`). `kickflip join` in a folder starts its board's orchestrator through it too. `join --session` is for pages and refuses a board; its `--template` and `--items` are gone.
- **`kickflip board [<name>]` prints and changes nothing**: `kickflip attach` to open the board's orchestrator and `/kickflip handoff` to send it work; in a repo with no board, the `kickflip join` line that makes one. It takes no flags.
- **The hub has a line of its own**, `/kickflip orchestrator '<name>'`, to start and to resume. The prompt under it names the watcher to launch. Nothing reads those words to decide who a session is: the manifest's owner record says so, and `kickflip board` run by that owner prints its watcher again.
- **The hub resumes only a session it started**, by its start's record, `fresh-state.json`, which follows the session to the id a resume brings it back under. A session that joined by hand on an older kickflip keeps its board until it ends or is stopped; the hub then starts its own.
- **`kickflip join` gives an imported board its folder.** An import records none, and the joining session used to bring it. Run in a git folder, join takes the board it names, or with no name the only folderless board on that repo. It makes the base worktree, records it and starts the orchestrator. The board keeps its exported branch and its way of landing. A folder on another repo, or without the board's branch, is refused.
- **Taking a folder stamps the board with this HOME.** An exported board carries the HOME it was made under, and under another one it would run inert. An import alone leaves the stamp, so the board does nothing until its folder is given, while the old host may still run it.
- **An export leaves out the owner's label**, which only the old join line read.

## Checked first

- **A host where the hub can't start Claude in the background**: none that kickflip supports. The start needs only the Claude Code version doctor requires. A logged-out Claude or a reached usage limit holds every session alike, and `kickflip attach` says which.
- **A course's session** owns a page, not a board. It keeps `kickflip page --session`.

## Considered

- **Keeping `--force` for a stuck orchestrator**: Exit in the Orchestrator panel stops it, and the hub starts another.
- **Telling the hub's sessions by an environment variable**: the owner record already says it.
