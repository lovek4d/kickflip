---
status: accepted
---

# One flow starts an orchestrator when a wait needs one

Amended by [a restart always starts a new session](2026-12-24-1302-a-restart-always-starts-a-new-session.md): a Restart takes the stopped session off the board's record, so the flow starts a new one after it.

A board's orchestrator could be started from six places: New board started one behind the open board
([the hub starts a new board's session](2026-10-31-0137-the-hub-starts-a-new-boards-session.md)), Restart and rename
resumed the session they stopped, Reopen resumed the recorded one, the board page's tap on an asleep board posted
`/_hub/wake`, and the hub's session check resumed a stopped session once an event landed, restarted a deaf one after 2
minutes, and restarted an idle one fresh once its prompt cache lapsed
([an idle orchestrator restarts fresh once its prompt cache lapses](2026-11-17-2330-an-idle-orchestrator-restarts-fresh-once-its-prompt-cache-lapses.md)).
Each path had its own resume-or-fresh choice, its own failure handling and its own audit line, and a board whose start
failed in one path (a New board whose `claude --bg` left no session record) was in none of the others'.

Decided:

- **The hub's session check is the one flow that starts an orchestrator.** `hub/sessions.mjs checkSessions` gives a
  board none listens on an orchestrator once `data/orchestrator-waits.json` holds a wait that needs one: any wait but
  `limbo`, and none whose `owed` is null (in another's hands). That covers a board that never had a session, a stopped
  or crashed one, and a deaf one (its session runs with no watcher), which is stopped first. A board with nothing owed
  is left alone, so a session that idles out stays stopped.
- **Resume inside the prompt cache, else fresh.** `startOrchestrator` resumes the recorded session while its last turn
  is under `CACHE_TTL` (one hour) old, and otherwise starts a fresh one, recorded in `fresh-state.json` so its join
  prints the brief. The hub board's comes back in its tmux session either way.
- **New board, Restart, rename and Reopen only stop or set up.** New board clones and opens the board, whose onboarding
  tasks wait in Todo owing a grill brief, and the flow starts its orchestrator for them. Restart stops the session and
  restarts the server; rename stops it and moves the board; Reopen restores the manifest entry. Each clears the
  route's outage record so the flow starts afresh.
- **A tap on an asleep board's page starts nothing.** `/_hub/wake` and the page's wake on open go; the board reads
  asleep until a wait needs its orchestrator.
- **A listening orchestrator idle past an hour is only stopped.** Its prompt cache has lapsed, so the next wait starts
  it fresh; nothing restarts it while nothing waits.
- **A deaf session keeps its guards.** It is stopped and started again only while it idles, once an event landed since
  the hub saw it deaf or that lasted 2 minutes, and while no builder of the board is open and no land is queued
  ([the hub restarts a session not listening and a server not answering](2026-11-15-0123-the-hub-restarts-a-session-not-listening-and-a-server-not-answering.md)).
- **One outage record per board.** `resume-state.json` keeps `down_since`, the start's `started_at` and an `error` or
  `pushed_at`; the owner gets one push if the board still isn't listening 5 minutes after the start
  ([a session that stopped after a failed wake is wakeable again](2026-12-04-0100-a-session-that-stopped-after-a-failed-wake-is-wakeable-again.md)).
- **A board with a folder and no session reads asleep.** A New board before its first start is not a fault.

Consequences:

- A New board's orchestrator starts at the session check after the board opens, not at once.
- Restart, rename and Reopen no longer answer with the session they started, and a reopen no longer fails on a resume.
- The sidebar's asleep, starting and not-listening states stay as they were; telling them apart for a board waiting on
  this flow is separate work.
