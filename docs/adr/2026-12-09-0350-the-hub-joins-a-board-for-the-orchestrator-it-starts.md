---
status: accepted
---

# The hub joins a board for the orchestrator it starts

[One flow starts an orchestrator when a wait needs one](2026-12-09-0300-one-flow-starts-an-orchestrator-when-a-wait-needs-one.md)
made the hub's session check the one place a board's orchestrator starts. A fresh start still prompted
`/kickflip board '<name>'` and left the session to run doctor, then its own join (board files, owner record, the join
handshake and a GitHub poll it waited on), then the brief, and only then its watcher. Measured on this host's fresh
starts (12/01 to 12/07), the watcher launched 17 to 22 seconds after the start; doctor took about 7 of them and the
join with its poll 3 to 6. Until the watcher runs, the board isn't listening.

Decided:

- **The hub joins.** Before it spawns a fresh background session, `hub/sessions.mjs startOrchestrator` sets the board's
  files up (`hub/board-join.mjs setUpBoard`, the join's own step), leaves its owner record with the folder and no
  session, and writes the start mark. After the spawn it records the new session as the owner from `claude --bg`'s
  output, runs the join handshake (`joinHandshake`, which `kickflip board` runs too) and asks for a GitHub poll it
  doesn't wait on.
- **The session's one step is its watcher.** The start prompt is `/kickflip board '<name>'` and a line saying the hub
  joined it: skip doctor and the join, launch `<node> <kickflip>/bin/wait-events.mjs <route> "$CLAUDE_CODE_SESSION_ID"`
  as a background task, then read the brief while it waits. `claude --bg` ignores `--session-id`, so the hub can't
  name the id; every Bash command in the session has `CLAUDE_CODE_SESSION_ID`, its own id. A resume prompts the same
  watcher step, since the hub already records the id it comes back under. SKILL.md's step 1 sends a hub-joined session
  straight to Watch.
- **The start mark closes the race.** The watcher can start before the hub records the owner. Before the spawn the hub
  writes `data/.watch-start.json`: the old session's watcher cursor wound back to the outage's mark (as the owner
  move carried it before), or the mark alone. A watcher with no cursor of its own takes that file as its cursor by a
  rename (`hub/boards.mjs claimStart`), and the hub does the same after recording the owner when the watcher hasn't,
  so whichever comes first takes it once and lines written while the board had no session still wake it.
- **The first watcher prints the open waits.** A wait is what starts the session, but the line that opened it sits in
  the waits records, which the outage's mark doesn't name, so a cursor starts past it. A session's first watcher on a
  board (no `data/.waits-shown-<session>.json` yet) wakes at once while a wait needs the orchestrator
  (`board/domain.mjs needsOrchestrator`) and prints the waits, as every wake does. This is the one place the waits
  reach a new session, whoever started it; the brief still lists none, and the start prompt stays one watcher step.
- **No session while one starts.** The owner record holds no session from just before the spawn until the hub
  records the new one, so the new watcher never reads the stopped session as the owner and exits as handed over.
- **The watcher stays** ([orchestrators keep the watcher: channels can't wake a background session](2026-12-08-2245-orchestrators-keep-the-watcher-channels-cant-wake-a-background-session.md)).

Not changed: the hub board's session, which runs in tmux under an id the hub picks (`--session-id`), still joins
itself; `kickflip start`, a bare `kickflip join` in a folder and a New course start sessions that join themselves.

Consequences:

- A start that fails after the hub cleared the owner's session leaves the board with its folder and no session; the
  next wait starts it fresh, as for a board that never had one.
- A start mark left by a start that failed is replaced by the next start's.
