# Exit stops the orchestrator, and the next wait starts a new one

Amended by [the orchestrator's waits are in its one sheet](2027-01-01-1730-the-orchestrators-waits-are-in-its-one-sheet.md): Exit is at the foot of the Orchestrator sheet, always in reach.

Superseded in part by [one status says how the orchestrator is, in the sidebar too](2026-12-25-0106-one-status-says-how-the-orchestrator-is-in-the-sidebar-too.md): the button shows while a session runs, whatever the state's word.

lovek4d/kickflip#2003. Supersedes in part [one Orchestrator row holds its state, joining it and Restart](2026-12-24-1303-one-orchestrator-row-holds-its-state-joining-it-and-restart.md) and [a board restarts from its menu, below Pause](2026-12-18-1250-a-board-restarts-from-its-menu.md). Amends [the restart card lists what a restart stops](2026-12-24-0400-the-restart-card-lists-what-a-restart-stops.md), [a restart always starts a new session](2026-12-24-1302-a-restart-always-starts-a-new-session.md) and [a red line per hub fault tops every board](2026-12-21-1453-a-red-line-per-hub-fault-tops-every-board.md).

The Orchestrator panel's Restart stopped the session, restarted the board's server, waited for it and toasted that the board was back. No orchestrator was back by then: the hub starts one only when something waits on it. The owner asked whether it should "just kill it then let it restart on its own", then picked the word: "Use exit instead of kill, and make the button danger color".

- **Exit stops the session and nothing else.** `POST /_hub/exit-orchestrator {route}` (`hub/exit-orchestrator.mjs`) stops it, takes it off the board's record, leaves the start mark and clears the board's outage, as Restart did. The board's server runs on, so its page stays up, and builds keep running. The next wait starts a new session through the hub's one start flow, never the stopped one.
- **Server restarts are elsewhere.** `kickflip restart <route>` restarts a board's server and leaves its session, and the hub still restarts one that hangs or runs older code by itself.
- **The button** is filled red, under "It will restart automatically when needed.". It shows while there is a session to stop: not asleep, waking up or starting. It asks first, in the card that lists what stops, whose own Exit is red too. While the request is out it reads Exiting… and is disabled, and the rest of the panel stays as it was.
- **An exit says nothing when it works**: the panel's state is the answer. A failed one says why in red under the button until the next tap, and toasts only if the panel was closed meanwhile.
- **Waking up** is a state of the panel and the menu's row, in the grey pulsing dot and count the sidebar uses, from when the wait that starts the session began. With nothing waiting the state is **Asleep**, for a board that never had a session too. **Not listening** also covers a board with no session that the hub can't start one for, and says so.
- **A fault line names Exit only when Exit can help**: the fault is about this board's orchestrator (`exit` on the fault, `hub/faults.mjs`) and the panel offers the button. A server that is down or didn't come back names no button.
- **A button that stops something is red**, a line of the Colour rule (CONTEXT.md, AGENTS.md).

Considered: naming it Kill, the owner's first word, which reads as harm to the work; and keeping the server restart in the button, which made the owner wait on a server that had nothing wrong with it.
