---
status: accepted
---

# Agents call the board through its server's MCP endpoint

The benchmarks on #1403 and #1417 found an MCP server for the board's commands cut an orchestrator's and a builder's rounds: fewer turns (no `--help` loads, no shell errors), fewer input tokens, and calls answered in milliseconds where each CLI call starts node and loads the board (500-800 ms a read). The owner asked for the server, headless agents first, then "an api behind the mcp, rather than the cli", and, on what remains of the CLI, to keep it for scripting, out of users' sight.

Decided:

- **The commands are one module.** `board/commands.mjs` holds every board command as `[positionals, flags, run]` with the checks that wrap them, and `runCommand(name, args, flags, {route | site})` runs one and returns the lines it prints. `board/bin/board.mjs` is the CLI's front: argv parsing, `--help` from its USAGE, and printing. Behaviour is unchanged.
- **The endpoint lives in each board's server.** `POST /mcp/<role>` on the board, `/<route>/mcp/<role>` through the hub, speaks MCP's JSON-RPC as plain JSON: no session id, no server-sent stream (a GET is 405), a notification answered 202. A process on this host reaches it with no cookie, as it posts an event. Each `tools/call` runs `runCommand` in the server, which already holds the board, so the page updates as the call lands and the server is the one writer for every agent call. What a command prints with `console` while it runs goes into its own call's answer (an `AsyncLocalStorage` per call), never another's.
- **A command that owns its process runs as the CLI.** `builder done`, `builder verified`, `land`, `merge`, `test`, `build` and `install` record the running process's pid as the land's or test run's (finish.mjs, build-turns.mjs), which the board reads to tell a live run from a dead one and which a stop kills. In the server that process would be the server, so these run as `kickflip board` in a child of the server, and the tool returns what it printed. They take minutes, so node's start is noise there. The ones that can start a land run detached and outlive the call ([A land started from a tool call runs as a detached lander](2026-12-10-1100-a-land-started-from-a-tool-call-runs-as-a-detached-lander.md)).
- **Tools are written by hand, per role.** `board/mcp-tools.mjs` gives each command one tool, named by its words joined with `_`, its input the command's positionals and flags under their own names, and a description cut from its USAGE. A schema generated from argv once merged two fields into one and broke `builder progress`, so none is generated; `board/mcp.test.mjs` holds every tool to its command's positionals and flags, and every command to a tool of the orchestrator's. A role lists only its tools: a headless agent's are the commands its brief names, the orchestrator's every one.
- **A task is a resource, and so are the waits.** `kickflip://<route>/<file>/<id>` is a task's summary, its thread and notes at `/thread` and `/notes`; `kickflip://<route>/waits` is the orchestrator's waits as the watcher's lines. The watcher stays a background task: a resource wakes nothing.
- **The hub's launches carry the config.** A Claude agent the board launches (`board/agents.mjs launchAgent`) gets `--mcp-config` for its role's endpoint and a system-prompt line saying the tools are the commands its brief names, with the CLI as the fallback. A board's orchestrator gets every tool the same way; a course's session, which is no board, gets none. A session resumed in the background keeps the flags it started with, so one started before this gets the tools at its next start. No tool is allowed by name: the owner left them to auto mode, as Bash is. A Codex agent keeps the CLI.
- **The CLI stays, for scripts.** `kickflip board --site <route> <command>` keeps every command on the same functions: Run cards, scripts, a session with no MCP config, and Codex call it. `kickflip --help` lists only setup and config (init, doctor, update, uninstall, tailnet, feedback, board, page, join, handoff); the rest stay in `bin/kickflip.mjs`'s header and `docs/reference.md`.

Not done here: the page's HTTP routes still call the store's functions themselves rather than `runCommand`; they take the owner's taps, which no command covers, so moving them is its own change.

Considered:

- the server shelling out to the CLI for every call (the benchmark's shallow shape). It keeps node's start on each call and two writers.
- a stdio server per session. Each session would start its own node and load the board, and the server would not be the one writer.
- an HTTP API for agents without MCP. Agents would reach it through `curl` in Bash, which brings back the shell's permission refusals.
