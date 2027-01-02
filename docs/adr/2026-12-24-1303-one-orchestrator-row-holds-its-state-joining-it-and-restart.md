# One Orchestrator row holds its state, joining it and Restart

Superseded in part by [the orchestrator's waits are in its one sheet](2027-01-01-1730-the-orchestrators-waits-are-in-its-one-sheet.md): the row opens a sheet that holds the waits too, and the menu has no Waits row.

Superseded in part by [Exit stops the orchestrator, and the next wait starts a new one](2026-12-24-2120-exit-stops-the-orchestrator-and-the-next-wait-starts-a-new-one.md): the panel ends in Exit, not Restart, has no line on leaving with /exit, and reads Asleep or Waking up where it read "No session yet".

Amends [the board menu shows how to join the orchestrator in a terminal](2026-11-17-1500-the-board-menu-shows-how-to-join-the-orchestrator-in-a-terminal.md), [a board restarts from its menu, below Pause](2026-12-18-1250-a-board-restarts-from-its-menu.md), [Active waits is the board menu's first row](2026-12-02-0616-active-waits-is-the-board-menus-first-row.md) and [the board filter is the board menu's Show row](2026-12-04-1107-the-board-filter-is-the-board-menus-show-row.md).

The board menu had a row to join the orchestrator, showing its state, and another to restart it. Both are about the one session, and its context reading was only in the sidebar. The owner picked one row for all of it, and shorter names for the rest.

- **The rows**, in order: **Filters** (the Show row, whose second level's back row reads Filters too), **Waits** (Active waits, disabled at 0), **Orchestrator** and **Settings**. What Filters and Waits open is unchanged.
- **The Orchestrator row** shows the session's state as a dot and word, and opens the panel titled Orchestrator. The panel holds, in order, the state; how full the context window is; the command to join it, with Copy and how to leave it running; and Restart under a line, with "Restarting stops the work under way." above it. Restart shows only for a board whose server the hub runs, and asks in the same card as before ([the restart card lists what a restart stops](2026-12-24-0400-the-restart-card-lists-what-a-restart-stops.md)).
- **Working** is an orange state of its own, read from the working mark a card holds while the session's own topic is on it. A builder at work doesn't set it.
- **Context window N% used** is the sidebar's reading in its tones, orange above 80% and red above 90%, and says how long ago it was read once it is old. It is left out with no session, while one starts and while a restart runs.
- **After a restart** the state reads "No session yet" and no command shows until a new session is recorded, since the old one can't be joined ([a restart always starts a new session](2026-12-24-1302-a-restart-always-starts-a-new-session.md)). A server that doesn't answer reads Server not answering, with the saved command only if its session wasn't just stopped.
- **What the panel says shows in the panel.** It is a modal, which covers the page's own toasts, so it draws its own. Following a link to a card closes it, or it would cover that card.

Considered: naming the orchestrator's model in the panel. The owner left it out: Board Settings holds it.
