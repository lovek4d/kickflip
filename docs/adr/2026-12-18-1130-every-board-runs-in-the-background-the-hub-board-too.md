# Every board runs in the background, the hub board too

Superseded in part by [kickflip attach opens any board's orchestrator, and no board is the hub board](2026-12-25-0601-kickflip-attach-opens-any-boards-orchestrator-and-no-board-is-the-hub-board.md): the `hub: true` flag, its prompt line and page, `kickflip hub`, `join --hub` and the one-time move out of tmux are gone. Every board still runs in the background, and Reauth's terminal stands.

Supersedes [boards run in the background, sleep and wake from the page, and the hub board runs in tmux](2026-11-03-0313-boards-run-in-the-background-and-the-hub-board-in-tmux.md) on the hub board's session. Amends [every Claude the hub starts reads kickflip's setup-token](2026-12-16-1400-every-claude-the-hub-starts-reads-kickflips-setup-token.md) on how Reauth gets its terminal and on the hub board's pane, and [a logged-out Claude shows red and pushes once](2026-11-14-1500-a-logged-out-claude-shows-red-and-pushes-once.md) on reading that pane.

The hub board ran in the foreground inside tmux so the owner had a session to type into. `claude attach` now opens any background session in a terminal, and the tmux path had its own start, stop, resume and token code. The owner: "I would like to drop tmux entirely tbh, this should run background agents by now".

## Decision

- **The hub board's session is a `claude --bg` session.** It starts, resumes, restarts and idles out on the path every board takes (`hub/sessions.mjs` `startOrchestrator`), with the setup-token from `claudeEnv`. Its prompts end with one more line, which points it to `docs/hub-session.md`. Past the prompt cache's hour it starts fresh like any board, where tmux kept it open.
- **`kickflip hub` runs `claude attach <short id>`.** With no session running it starts one first, through the same start flow. `kickflip join --hub` does the same for the board it makes. The board menu's Join in terminal shows `claude attach` on every board.
- **`hub: true` names the board `kickflip hub` opens**, the one that works on kickflip itself. How a session runs no longer depends on it.
- **A logged-out hub board reads like any other**: by its transcript's error field and the saved login's expiry. Nothing reads a pane.
- **Reauth runs under the system's `script` command.** `claude setup-token` shows its link and takes the code only in a terminal. The owner picked this: "Give it a terminal with the system's script command". `terminalArgv` in `hub/claude-reauth.mjs` is the one place that picks the argv: BSD's `script -q /dev/null <words>` on macOS, util-linux's `script -qfec '<line>' /dev/null` elsewhere.
  - The terminal is set to 1000 columns, so the link prints on one line.
  - BSD's `script` refuses a socket as its input, which is what Node's pipes are, so its input comes through `cat`. The two run in one process group that ends when either does: cancel, a second start and the hub's own exit all end the sign-in.
  - The text is read with its terminal escapes stripped, and the link and token only once something follows them.
- **An upgrade moves a hub board still running in tmux.** The first session check that finds its session live outside the background, and not busy, stops it and resumes it with `--bg` under the same id. The manifest's `migrated` list gets `hub-board-background`, so it happens once; a session busy in a turn waits for a later check. The move is in `checkSessions`, not in `board/migrations.mjs`: those run under the manifest lock, which a resume takes itself.
- **tmux is no prerequisite.** Doctor doesn't look for it.

## Considered

- **A pty package** (`node-pty`) for Reauth: a native build for one command the system already has.
- **Keeping tmux for Reauth only**: an install step for a sign-in used about once a year.
- **Resuming the hub board however old it is from `kickflip hub`**: a second start rule for one board. A fresh session gets the board's brief, as on any board.

## Trade-off

The move can't tell a session in tmux from one the owner opened in a plain terminal and joined as the hub board: either goes to the background once, and `kickflip hub` opens it again.
