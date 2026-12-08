# Orchestrators keep the watcher: channels can't wake a background session

T-1182 asked whether an orchestrator could hear its board as MCP channel notifications, with the watcher as a fallback. A spike on Claude Code 2.1.339 sent one `notifications/claude/channel` message from a throwaway MCP server to a session at rest.

- **A foreground terminal session woke** and answered the event on its own.
- **A background session (`claude --bg`) did nothing.** The notification arrived, but no turn started and no channel was registered. Every board orchestrator the hub starts is a background session.
- **Why.** A channel from a server of our own loads only with `--dangerously-load-development-channels`, whose warning must be confirmed at every start and which a background session drops silently. Without it only plugins on Anthropic's approved list may send channel messages. Channels also come only from a server the session starts itself over stdio, while the board's MCP endpoint is HTTP.

The owner (12/08) kept the watcher and closed the task as research. Orchestrators go on hearing their board through `bin/wait-events.mjs`, with the Stop hook that has them relaunch it. Running orchestrators as foreground tmux sessions with the development flag was turned down: it rests on a "dangerously" flag, a preview protocol and scraping the warning screen, and gives up the background session's attach and respawn.

**What would reopen it:** a Claude Code release that lets a background session load a channel from our own server, or channels leaving research preview.

The side goal, a read-only way into a board for sessions that aren't its orchestrator, became its own task; it needs no notifications.
