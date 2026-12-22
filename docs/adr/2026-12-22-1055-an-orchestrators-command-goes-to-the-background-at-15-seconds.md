# An orchestrator's command goes to the background at 15 seconds

The owner, 12/22 (lovek4d/kickflip#1851): "Orchestrator should always run tasks as background so it can stay responsive,
how enforce?" A session takes in a new message only between tool calls, and on 12/22 one of the owner's waited 2 minutes
behind a command watching GitHub's tests. Claude Code lets a foreground command run 2 minutes, or up to 10 when the call
asks for it.

## Decision

- **Claude Code enforces it.** `BG_SETTINGS` (`board/agents.mjs`) sets `BASH_DEFAULT_TIMEOUT_MS` and
  `BASH_MAX_TIMEOUT_MS` to 15000 in its `env`. A foreground command still running at 15 seconds moves to the background,
  runs on, and tells the session when it ends. Nothing is stopped, and a message changes only what the orchestrator does
  next.
- **Every session the hub starts has it**, the hub board's included, and so do the subagents such a session runs. A
  background session the hub resumes keeps the settings it started with (`hub/sessions.mjs resumeArgv`), so one started
  before this change gets the limit at its next fresh start. An orchestrator the owner runs in their own terminal doesn't launch with `BG_SETTINGS`, so it isn't covered.
- **Builders, planners and reviewers keep Claude Code's own limits.** Claude Code passes a session's `env` on to its
  shell, so a builder that a command in that shell launches would run under the limits too. `inherited`
  (`hub/claude-login.mjs`) drops them from the environment of every agent kickflip launches.
- **The skill keeps one line**: start what waits in the background. That frees the session at once, not after 15
  seconds.
- **Calls to the board's MCP tools aren't Bash commands**, so the limit doesn't reach them.

## Checked

On Claude Code 2.1.355, with these settings, on 12/22:

- A call that asked for 10 minutes was moved at 15 seconds, in `claude -p` and in a `claude --bg` session, and the
  command ran to its end after the turn was over.
- A background command's own limit is unchanged: 10 minutes by default, and 2 hours at most. The watcher runs as one, so
  the setting doesn't shorten it.
- A moved command is stopped after 10 more minutes in the background. Before, the longest a foreground call could ask for
  was 10 minutes. Work that needs longer starts in the background with its own `timeout`.

## Considered

- A line in the brief alone: it depends on the orchestrator remembering it.
- A PreToolUse hook that lowers each call's `timeout`: the settings do it without one.
