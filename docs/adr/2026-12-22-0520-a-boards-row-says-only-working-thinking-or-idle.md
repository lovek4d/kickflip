# A board's row says only working, thinking or idle

Superseded in part by [waking up is the phase before thinking](2026-12-22-1130-waking-up-is-the-phase-before-thinking.md): the row reads waking up, above idle, while something waits on an orchestrator that thinks about nothing yet. Also by [one status says how the orchestrator is, in the sidebar too](2026-12-25-0106-one-status-says-how-the-orchestrator-is-in-the-sidebar-too.md): the row reads asleep in place of idle while the orchestrator is.

lovek4d/kickflip#1790. The owner found "main failed test: …" in the sidebar obtrusive: "Sidebar board status should only be (in priority order) working, then thinking, then idle. No other text goes there, simplify it. Always have one of these states present."

- **Working** (orange, pulsing) while any agent has an open record on the board: a builder, lander, reviewer, planner or visual.
- **Thinking** (blue, pulsing) while a task, a New ask or another board's question on it reads thinking…. The board sends it as `thinking` and `thinkingSince` in `GET /_claude/needs` (`board/needs.mjs`), in place of its `working` count of events picked up, most of which read waiting on their cards.
- **Idle** (grey) otherwise: asleep, starting, stopped, with no session yet, or never answered. Join in terminal in the board's menu says which.
- **Chips stay** beside the word, and so does the context percent. Working and thinking end with their duration; idle has none.
- **Faults leave the row for the red lines** at the top of every board. Three had no line and gain one: a board whose server is down, one that stopped listening with its context full, and a logged-out Claude. Claude's login is the host's, so it is one line naming every board it stopped, in place of each board's own not listening line. A start that failed says so before a full context does, since it names the error.
- **A pause leaves the row.** The board's menu, its header and the Hub row say paused; the row says what still runs.
- **A row whose board stopped answering** keeps its last word and chips, flat grey after 15 seconds, with no "(stale)". That now covers a board whose server is down, so a restart doesn't flick a working row to idle.
- **Boards only.** A page's row keeps down, starting, stopped, asleep, working and its lesson count.

A board not listening with no event waiting has no red line, as before; its menu, its header and the logo's dot still say it.

Amends [the sidebar reads an orchestrator as asleep, starting or not listening](2026-12-09-0400-the-sidebar-reads-an-orchestrator-as-asleep-starting-or-not-listening.md), [a board row keeps its last needs answer and goes gray when stale](2026-11-11-1500-a-board-row-keeps-its-last-needs-answer-and-greys-when-stale.md), [the sidebar draws ctx full, host busy and paused rows as the hub sends them](2026-11-16-1100-the-sidebar-draws-ctx-full-host-busy-and-paused-rows-as-the-hub-sends-them.md), [a red test run on main is a hub fault](2026-12-17-1153-a-red-test-run-on-main-is-a-hub-fault-and-a-release-refuses-it.md), [a run that hits logout reddens its card line and its board's row](2026-11-17-0320-a-run-that-hits-logout-reddens-its-card-line-and-its-boards-row.md), [Pause board and Pause hub pause new work by hand](2026-11-05-1849-pause-board-and-pause-hub-pause-new-work-by-hand.md), [sites report what waits through `/_claude/needs`](2026-10-29-1639-sites-report-what-waits-through-claude-needs.md) and [a red line per hub fault tops every board](2026-12-21-1453-a-red-line-per-hub-fault-tops-every-board.md).
