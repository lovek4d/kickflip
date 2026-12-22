# A task reads waking up… while its orchestrator starts

Superseded in part by [waking up is the phase before thinking](2026-12-22-1130-waking-up-is-the-phase-before-thinking.md): only the first wait reads it, an asleep board's too when nothing holds its start, until it is thought about; it has no ellipsis and a pulsing dot.

The owner asked for a "waking up…" state before "waiting", to tell an orchestrator that isn't running apart from a place in its queue. The hub already knows the difference (`hub/boards.mjs listenState`), and only the sidebar and header said it: a task read "waiting…" either way.

## The words

While the board reads `starting`, everything that waits on the orchestrator reads **"waking up…"**: a thread message's or tap line's footer, a builder's judgment calls, a New task, another board's question and a card's status line. Once the board listens they read "waiting…" (a card, "waiting for orchestrator") until pick-up, then "thinking…". The word is grey as "waiting…" is ([Waiting and paused read gray](2026-11-05-1200-waiting-and-paused-read-gray.md)) and counts from the same moment, so the count doesn't restart when it changes.

`asleep` and `deaf` keep "waiting…". Asleep lasts until the hub starts a session, and "waking up…" before it has would be untrue when a pause holds the start. Deaf is a fault, which the sidebar shows in red.

The sidebar and header keep "starting" ([The sidebar reads an orchestrator as asleep, starting or not listening](2026-12-09-0400-the-sidebar-reads-an-orchestrator-as-asleep-starting-or-not-listening.md)): there the word is about the board, and on a task "starting" already means its build.

## The state is a field

`board/with-hub.mjs withHub` sets it, so the page reads a field: state `starting` on an ask, a board's question and a thread entry, and `waking` on a card with a wait. `/api/thread` answers through the same function as the board's sync, so a thread read on its own says the same.

This replaces the "waiting for the orchestrator" a New board's asks read ([A new board opens empty while its orchestrator starts](2026-11-17-0254-a-new-board-opens-empty-while-its-orchestrator-starts.md)).

## An open page redraws

The watcher's start writes `data/watcher.json`, which signals the board, so starting turns to listening at once. The hub records a start in `resume-state.json`, outside every board's folder, so the start flow tells each board whose start began or was given up (`board/files.mjs tellBoard`). Without that an open page would hear of it at the minute's check, by when the orchestrator may be up. The record is written once the launch returns, so a board reads "waiting…" for those first seconds.
