# Rules for an orchestrator's state and the hub's settings

These rules were written only in the glossary. Each was checked against the code and moved here as [a glossary entry says what the word means, and its rules are in decisions](2026-12-25-1600-a-glossary-entry-says-what-the-word-means.md) says, under the word it is about.

### Automatic restart

- The restart of a session the usage limit left without a watcher is held by nothing on the board once the limit resets: not a busy session, an open builder, or a land queued or landing (`hub/sessions.mjs` `checkSessions`). Any other restart of a session not listening waits for all three (`restartHeld` in `hub/auto-restarts.mjs`).

### Status word

- A page's sidebar row, for a site that isn't a board, reads the first of these that holds: down (red), starting (orange) or stopped (grey), which are its server's state; working (orange); starting (orange) or asleep (grey), which are a course's session; then its lesson count (green). With none it reads nothing (`hub/home.mjs` `pageStatus`).

### Orchestrator wait

- No wait is written by hand. The board server reads each one off the board's stored facts, on every board change and once a minute (`board/server.mjs` `checkWaits`), and keeps the list in `data/orchestrator-waits.json`.
- A wait ends only when its fact ends, as when the command its line names runs (`item set --phase ready`, `builder answer`, `reply`), and it is gone at the next check. No timer clears one.
- A wait that wakes the session prints "waiting on you now: …", and a reminder prints "still waiting on you: …" (`bin/event-lines.mjs`).

### Push

- A login push, for a logged-out Claude or a login that runs out tomorrow, always goes, whether or not the owner is looking at a board (`hub/logged-out.mjs` `checkLoggedOut`).

### At the host

- The owner is at the host while its screen is unlocked and a key or the pointer was used in the last 3 minutes, whatever app is in front (`hub/presence.mjs` `readPresence`). A reading that fails counts as away.

### Check cadence

- After each check the hub records, in `deaf-state.json`, each board that is not listening while an event its orchestrator hasn't heard has waited 15 minutes, and drops the record once the board listens (`hub/boards.mjs` `checkListening`). Then it sends the pushes no device took.

### Hub settings

- The summary rows are, in order: Pause hub, Devices, Notifications, Overnight work, Rules for every board, Reviewers and Closed boards (`board/public/view-hub-settings.js`).

### Board Settings

- Its sections are, in order: Description, Repo (its branch and its Build target), Scripts, External tickets, Landing, Overrides, Permissions, Reviewers, Rules, Schedules, and Board, which holds Rename board and Close board (`board/public/view-settings.js`). Landing shows only on a board whose folder is a Git repo, and Reviewers only on one that opens PRs.

### Waiting count

- The Home Screen app's badge is the sum of the counts of every site with an owning session. A site that has never answered `GET /_claude/needs` has no chip and adds nothing to the sum (`hub/hub.mjs` `badgeTotal`).
