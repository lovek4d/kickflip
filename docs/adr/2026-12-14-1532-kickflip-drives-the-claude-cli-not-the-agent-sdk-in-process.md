# Kickflip drives the Claude CLI, not the Agent SDK in-process

T3 Code, another tool that runs coding agents, drives Claude through the Claude Agent SDK from inside its server ([its Claude adapter](https://github.com/pingdotgg/t3code/blob/38576e11ca947446aa272b45154539762a926c96/apps/server/src/orchestration-v2/Adapters/ClaudeAdapterV2.ts#L2088-L2096)). The T3 Code audit (hub/T-1338, 12/11) asked whether kickflip should do the same.

## Decision

Kickflip keeps running Claude as separate CLI processes: each board orchestrator as a `claude --bg` background session (`hub/sessions.mjs`), and each headless agent as a detached `claude -p` (`board/agents.mjs`). The hub does not hold agent sessions in its own process.

The SDK runs the same Claude Code binary, as a subprocess of the program that calls it, and by default loads the same user and project settings, hooks, skills and permission rules as the CLI ([hosting](https://code.claude.com/docs/en/agent-sdk/hosting), [Claude Code features](https://code.claude.com/docs/en/agent-sdk/claude-code-features), read 12/14). So the choice is not about what an agent can do. It is about which process owns the session.

- **Agents outlive the hub.** The hub restarts itself for new code. The audit counted 132 restarts from 12/08 to 12/11, every one for new code, and kickflip's detached agents survived all of them. An SDK session belongs to the program that started it: the SDK documents resuming a conversation from disk ([sessions](https://code.claude.com/docs/en/agent-sdk/sessions)), not reattaching a new process to a running turn. T3 Code stops its Claude child with its server and continues the cut-off turns after. At kickflip's restart rate that would cut every turn in flight many times a day. A separate, rarely restarted process that holds the sessions would avoid it, at the cost of one more process to update and keep compatible.
- **Sessions can be attached.** The owner types into the hub board's tmux session, and `claude attach` opens any background session. An SDK session has no terminal.
- **The CLI's behaviour comes as it ships.** T3 Code's Claude adapter is large, and its issues show it drifting from the CLI ([pingdotgg/t3code#43790](https://github.com/pingdotgg/t3code/issues/43790), [pingdotgg/t3code#46669](https://github.com/pingdotgg/t3code/issues/46669), [pingdotgg/t3code#29393](https://github.com/pingdotgg/t3code/issues/29393)).

## What in-process would save

It would be a real saving. A server that holds a session's input stream can send it the next event as a message ([streaming input](https://code.claude.com/docs/en/agent-sdk/streaming-input)), and gets permission prompts and questions through a callback. There is no command that sends a running background session a message ([a board's session wakes when an event arrives, and live means its session runs](2026-10-30-1601-a-boards-session-wakes-when-an-event-arrives.md)), which is why kickflip has a watcher.

The audit counted about 1,840 lines of hooks and watcher code that would go. That is too high. What an in-process runner removes is:

- the launch, resume and log-reading code behind the agent adapters (`board/agents.mjs`, `shared/run-log.mjs`) and in `hub/sessions.mjs`;
- the hook that sends a permission prompt to the phone (`hub/permission-hook.mjs`);
- the wake step: the watcher exiting so its session takes a turn, and resuming a stopped session.

What stays with any runner:

- the guard hooks, which refuse a tool call from inside the agent's loop (`builder-guard`, `ask-gate`, `board-data-gate`, `waits-filter-gate`, `usage-gate`), though the SDK could take them as callbacks;
- the hooks that steer a turn: `watcher-stop`, while there is a watcher, and `board-messages`, which puts the owner's words into a running turn;
- the watcher's board logic: what is delivered, what still waits, and the rules that go with it.

The seam for another runner is the agent adapters. Moving the remaining Claude-or-Codex branches into them is lovek4d/kickflip#1650, which does not depend on this choice.

## What would reopen it

- The SDK gaining sessions that survive the host process, so a restarted hub takes up a running turn.
- The hub needing no restarts for new code.

Moving would also mean giving up terminal attach. A supported way to message a running `--bg` session would take away most of the reason to move: the watcher could go with no SDK at all (see [orchestrators keep the watcher: channels can't wake a background session](2026-12-08-2245-orchestrators-keep-the-watcher-channels-cant-wake-a-background-session.md)).
