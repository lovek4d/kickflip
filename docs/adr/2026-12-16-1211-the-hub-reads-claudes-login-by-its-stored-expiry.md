# The hub reads Claude's login by its stored expiry

A background orchestrator whose login had expired read as "not listening", its "didn't come back" push named nothing about the login, and after `/login` nothing tried it again until the owner tapped Restart. The hub's logged-out check ([a logged-out Claude shows red and pushes once](2026-11-14-1500-a-logged-out-claude-shows-red-and-pushes-once.md)) only read the hub board's tmux pane and headless run logs, by text. Workflow logic reads stored fields ([Workflow logic reads stored fields, never free text](2026-12-15-1538-workflow-logic-reads-stored-fields-never-free-text.md)), so the new signals are fields.

- **The expiry.** Claude Code saves the login in the Keychain item "Claude Code-credentials" on macOS, else in `~/.claude/.credentials.json`, as `claudeAiOauth`. Its `expiresAt` is the access token's, which Claude Code renews by itself every few hours; `refreshTokenExpiresAt` is when the login itself runs out (about four weeks on the owner's host). The hub (`hub/claude-login.mjs`) reads only `refreshTokenExpiresAt` and keeps it in `~/.claude/kickflip/claude-login.json` `{expires_at, seen_at, warned?}`; no token is kept.
- **A day ahead.** One push, "Claude's login runs out tomorrow", once per expiry.
- **Once it passes.** Every board's row reads "logged out: run /login" under one push, "Claude's login ran out: run /login", before any turn fails.
- **The backstop.** A board whose orchestrator's last assistant entry in its transcript carries Claude Code's `error: "authentication_failed"` reads logged out too, which catches a login revoked early. Only that field is read. A failure older than the login the hub last read (`seen_at`) no longer counts. Its "didn't come back" push reads "Claude's login expired: run /login, then tap Restart".
- **No start while logged out.** A board that reads logged out, or every board once the expiry passed, gets no start or restart from the session check. Each start's prompt would fail and queue in the session, which then replays them all at once after the login (seen on 12/16, when a board's orchestrator had been resumed hourly through the night). The hold goes in the board's audit log once.
- **A new login.** A changed `refreshTokenExpiresAt` is a new login. Each board that read logged out has its episode and its outage record ended (`sessions.mjs clearOutage`), so the next session check starts it as Restart does, with no tap: one start, one prompt.

## Considered

- **The Keychain item's modification date, or the file's mtime, as the login's change.** On the owner's host the Keychain item's date moved on a day with no `/login`, from a silent access-token renewal, so it would read every renewal as a new login; and that date is only in `security`'s printed attributes. The expiry field changes on a new login alone.
- **`expiresAt`.** It is the access token's and runs out every few hours while the login is fine.
