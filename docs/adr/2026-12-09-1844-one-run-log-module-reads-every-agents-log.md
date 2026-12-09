# One run-log module reads every agent's log

#1554. The owner asked whether every agent shares one notes flow and whether it could be one module with Activity. The research behind that question found that reading an agent run's log was spread across `board/headless.mjs` (`sessionIdOf`, `runFailure`, `sessionState`), `hub/usage.mjs` (`lastMatch`, `runLimit`, `runHeld`, the rate-limit windows), `hub/login-error.mjs`, `GET /api/log`'s inline tail, `agents.mjs`'s session-line parsers and `run-read.mjs`'s Activity steps. It also found the logs folder spelled in about 20 places.

## Decision

- **One module.** `shared/run-log.mjs` is the one reader of a run's log. It owns the folder (`logsDir(home)`), the name (`logName`, `launchedAt`, `AGENT_LOG`) and every read: `sessionId`, `runFailure`, `sessionState`, `runLimit`, `runHeld`, `lastResult`, `lastRateLimit`, `lastSteps` (read backward by chunk) and `readTail`. It lives in `shared/` because hub and board code both read it. Each caller keeps what it decides from a log (resume or hand off, relaunch or hold, pause line, logged out) and asks the module for the facts.
- **Two adapters.** `ADAPTERS.claude` (stream-json) and `ADAPTERS.codex` (plain text) each say which line names the session and what steps a line holds. `agents.mjs` names a launch's session with the same adapters. `lastSteps` takes the adapter from the run's record: Codex's for a Codex build or lander, otherwise Claude's. It is not guessed from the log's content, because a Claude log can open with stderr text that is not stream-json. A Codex log's non-blank lines become its Activity steps. Before this change a Codex run showed no steps. Failure, state, limits and results read Claude events only, which a Codex log does not contain, so for Codex they return what they did before.
- **One logs folder.** Every place that spelled `~/.claude/kickflip/logs` now calls `logsDir`. The exceptions are the `LOGS` of `hub/hub.mjs` and `bin/kickflip.mjs` (`path.join(HOME, 'logs')`, the same folder): both files are past 48 KB and may only shrink (`shared/source-size.test.mjs`), and the import would grow them. Tests still spell the path out.

Follows [a run's reader shows its notes and its activity](2026-12-09-1154-a-runs-reader-shows-its-notes-and-its-activity.md), whose Consequences named this module as later work.

## Consequences

- A new log format is a new adapter, and a new fact read from a log is a new reader in one file.
- `usage.mjs` no longer marks each log as Claude or not by its first byte. Nothing read that mark.
- `sessionId` takes a Claude session id only from the init event, the same rule a launch uses. Before, it took the first `session_id` on any line, which in practice was always the init event.
- Subagent grouping (`parent_tool_use_id`) is not built here; it belongs in the module's Claude adapter when it is built.
