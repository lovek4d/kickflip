---
status: accepted
---

# Agents call the board through its server's MCP endpoint

The benchmarks on #1403 and #1417 found an MCP server for the board's commands cut an orchestrator's and a builder's rounds: fewer turns (no `--help` loads, no shell errors), fewer input tokens, and calls answered in milliseconds where each CLI call starts node and loads the board (500-800 ms a read). The owner asked for the server, headless agents first, then "an api behind the mcp, rather than the cli", and, on what remains of the CLI, to keep it for scripting, out of users' sight.

Decided:

- **The commands are one module.** `board/commands.mjs` gathers every board command with the checks that wrap them, and `runCommand(name, args, flags, {route | site})` runs one and returns the lines it prints. `board/bin/board.mjs` is the CLI's front: argv parsing, `--help` and printing. Behaviour is unchanged.
- **The endpoint lives in each board's server.** `POST /mcp/<role>` on the board, `/<route>/mcp/<role>` through the hub, speaks MCP's JSON-RPC as plain JSON: no session id, no server-sent stream (a GET is 405), a notification answered 202. A process on this host reaches it with no cookie, as it posts an event. Each `tools/call` runs `runCommand` in the server, which already holds the board, so the page updates as the call lands and the server is the one writer for every agent call. What a command prints with `console` while it runs goes into its own call's answer (an `AsyncLocalStorage` per call), never another's.
- **A command that owns its process runs as the CLI.** `builder done`, `builder verified`, `land`, `merge`, `test`, `build` and `install` record the running process's pid as the land's or test run's (finish.mjs, build-turns.mjs), which the board reads to tell a live run from a dead one and which a stop kills. In the server that process would be the server, so these run as `kickflip board` in a child of the server, and the tool returns what it printed. They take minutes, so node's start is noise there. The ones that can start a land run detached and outlive the call ([A land started from a tool call runs as a detached lander](2026-12-10-1100-a-land-started-from-a-tool-call-runs-as-a-detached-lander.md)).
- **Each command is one tool, and each role lists its own.** A tool is named by its command's words joined with `_`, and its input is the command's positionals and flags under their own names. It is made from the command's record ([Each command is declared once, and its tool and help are made from it](2026-12-23-0156-each-command-is-declared-once-and-its-tool-and-help-are-made-from-it.md), which replaces "Tools are written by hand, per role" here). A role lists only its tools (`board/mcp-tools.mjs` `ROLES`): a headless agent's are the commands its brief names, the orchestrator's every one.
- **A task is a resource, and so are the waits.** `kickflip://<route>/<file>/<id>` is a task's summary, its thread and notes at `/thread` and `/notes`; `kickflip://<route>/waits` is the orchestrator's waits as the watcher's lines. The watcher stays a background task: a resource wakes nothing.
- **The hub's launches carry the config.** A Claude agent the board launches (`board/agents.mjs launchAgent`) gets `--mcp-config` for its role's endpoint and a system-prompt line giving the CLI as the fallback; its brief names the tools themselves (below). A board's orchestrator gets every tool the same way; a course's session, which is no board, gets none. A session resumed in the background keeps the flags it started with, so one started before this gets the tools at its next start. No tool is allowed by name: the owner left them to auto mode, as Bash is. A Codex agent keeps the CLI.
- **The CLI stays, for scripts.** `kickflip board --site <route> <command>` keeps every command on the same functions: Run cards, scripts, a session with no MCP config, and Codex call it. `kickflip --help` lists only setup and config (init, doctor, update, uninstall, tailnet, feedback, board, page, join, handoff); the rest stay in `bin/kickflip.mjs`'s header and `docs/reference.md`.

Amended 2026-12-24 (lovek4d/kickflip#1966): **a brief names the tools.** Every brief wrote each command as `kickflip board --site <route> …`, and one system-prompt line told a Claude agent to call the matching tool instead. Of the 59 newest sessions in the hub board's worktrees that called the board at least three times, 25 never called a tool, 42 made their first board call in the shell, and the shell took 581 calls to the tools' 461, though the tools read connected in each of the four builds looked at one by one. The brief's own words likely won over the one line. So:

- A Claude agent's brief names each tool and its fields, ``mcp__kickflip__builder_call {"key":"hub/T-12","text":"<call>"}``, and a Codex agent's the shell command. The kind's adapter says which (`shared/run-log.mjs` `ADAPTERS` `tools`).
- Both come from one helper, `board/brief-commands.mjs`, made from the command's record, so no brief is written twice. It throws on a command the role has no tool for, a field the command doesn't take and a call short of a required field.
- The words the board gives an agent as it runs (a resumed build's prompt, news, the refusals of `builder done` that say what to pass) name commands the same way, by its record's kind. A refusal of a mistyped call still speaks in flags, as the shell and the tools share it.
- The system-prompt line of a launched agent is now only the fallback: the same command in the shell, when the tools are missing or can't connect. The orchestrator keeps its line, since its skill still names commands.

Not done here: the page's HTTP routes still call the store's functions themselves rather than `runCommand`; they take the owner's taps, which no command covers, so moving them is its own change.

Considered:

- the server shelling out to the CLI for every call (the benchmark's shallow shape). It keeps node's start on each call and two writers.
- a stdio server per session. Each session would start its own node and load the board, and the server would not be the one writer.
- an HTTP API for agents without MCP. Agents would reach it through `curl` in Bash, which brings back the shell's permission refusals.
