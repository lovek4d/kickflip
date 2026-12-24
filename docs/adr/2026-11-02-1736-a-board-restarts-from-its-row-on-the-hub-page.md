# A board restarts from its row on the Hub page

Amended: the button moved to the board's menu ([a board restarts from its menu, below Pause](2026-12-18-1250-a-board-restarts-from-its-menu.md)); the hub's request and rules below stand.

Superseded in part by [a restart always starts a new session](2026-12-24-1302-a-restart-always-starts-a-new-session.md): the stopped session is never resumed.

The owner asked on hub/INT-260 for "a restart board button", for a board whose page is stuck or runs stale code, and settled take B of prototype `restart-board`: a Restart on each board's row of the Hub page, with Hub settings unchanged. The owner said it "should restart the orchestrator session and all, may be somewhat destructive and is for stuck boards".

- **What it restarts.** `POST /_hub/restart-board {route}` (`hub/restart-board.mjs`) takes the board's session lock, stops its recorded session (`sessions.mjs stopSession`), which stops any builder it started, and sets the site's `restart_at` as `kickflip restart` does, so the hub restarts its server. Once the new server answers, it resumes the recorded session (`resumeRecordedSession`). Cards, threads, notes and builder records stay. The session wake waits while a restart runs, so it never resumes the session in between. A server that hasn't answered after 30 seconds still gets its session resumed. Its port is then polled for up to 2 minutes (`STARTING_LIMIT`), and only a port silent past that answers with an error naming `kickflip logs <route>`.
- **The row.** Restart asks first in the confirm sheet: "Restart <title>? This stops its session mid-task, along with any builder it started, then restarts its server and resumes the session. Its cards and threads stay. For a stuck board." While the request is out, the row reads "Restarting · stopping its session, then starting it again" and the button shows a spinner. When it answers, a toast reads "<title> is back up, and its session is listening."; a refusal shows above the page.
- **Which rows.** Only a board whose server the hub runs from its `cmd`, with a session and folder recorded to resume. The hub board has Restart too, and its session comes back in its tmux session ([boards run in the background, sleep and wake from the page, and the hub board runs in tmux](2026-11-03-0313-boards-run-in-the-background-and-the-hub-board-in-tmux.md)). A session that another board also records is refused, as Close refuses it.
- **What the hub does by itself.** A session that runs but isn't listening, and a server that runs but doesn't answer, the hub now restarts on its own ([the hub restarts a session not listening and a server not answering](2026-11-15-0123-the-hub-restarts-a-session-not-listening-and-a-server-not-answering.md)). Restart stays for the rest: a server on old code that the owner wants restarted sooner, or a restart something held.

Considered:
- Take A, a Boards modal in Hub settings listing every board with Restart: one more place to look for a stuck board, away from the health that shows it is stuck.
- Restarting only the server: a stuck board's session is as likely the problem, and the owner asked for both.
- Answering at once and polling for the result: the row would need a second source for its state, while the request already ends when the board is back.
