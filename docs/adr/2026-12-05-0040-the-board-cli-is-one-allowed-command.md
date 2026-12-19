---
status: accepted
---

# The board CLI is one allowed command

Amended by [every lane move but into Done and out of Todo is the orchestrator's](2026-12-18-1652-every-lane-move-but-into-done-and-out-of-todo-is-the-orchestrators.md): which lane moves the orchestrator may make is the board's own rule, checked in the command, and no setting turns them off.

Owner, 12/04, after auto mode refused the orchestrator's split of a task: "and is there a structural fix for that rejection? this should never happen, the CLI should be allowed for the orchestrator to use, maybe part of init flow?" Then, choosing to build it all now beside the MCP server's task: "hopefully still simplifies the mcp migration".

Agents called the board CLI four ways: `node <real path>/board/bin/board.mjs` in the board's briefs, `node ~/.claude/skills/kickflip/board/bin/board.mjs` in SKILL.md, the repo's path on a kickflip board, and `node board/bin/board.mjs` from the repo. A Bash allow rule matches the command as written, so no single rule covered them. The refused split was a script: a shell function, `mktemp`, heredocs, `sed` and `$(…)` around three `item add` calls and an `item set`. Claude Code allows a compound command only when every part is allowed, so no rule for the CLI would have passed it.

Claude Code's docs (code.claude.com/docs/en/auto-mode-config): narrow Bash allow rules "stay in effect. Claude Code resolves them before the classifier runs"; broad ones (a wildcarded interpreter, a wrapper followed only by a wildcard, some wildcarded paths) are dropped in auto mode. The classifier reads `autoMode` from user settings and `--settings`, never from a project's `.claude/settings.json`. Checked on 12/05 with Claude Code 2.1.337 in a `-p` auto-mode session: with `--settings` carrying an `autoMode.hard_deny` entry that blocks any `kickflip board` command, the call was refused; with `Bash(kickflip board --site *)` allowed beside it, the same call ran. So that rule is narrow enough to be kept, and it is resolved before the classifier.

Decided:

- **One form: `kickflip board --site <route> <command>`.** `kickflip board <name>` already joins a board, so `--site` as the first word makes it the board CLI, which runs `board/bin/board.mjs`'s `main` in the same install. The briefs, SKILL.md, the board CLI's usage and a join's `brief` line all name it; `board.mjs <command>` in prose is short for it.
- **`kickflip` is on every launched agent's PATH.** A clone install puts no `kickflip` on the PATH, so the hub's sessions (`hub/sessions.mjs`) and the board's agents (`board/agents.mjs`) get `~/.claude/kickflip/bin` first on theirs, holding a `kickflip` link to the running install's `bin/kickflip.mjs`, made again whenever it names another install (`shared/board-cli.mjs`).
- **A split is one call.** `item split <key> --into "<title>|<notes.md>" … [--chain]` files each slice as `item add --parent <key> --split` would, staged or as an ask by the board's Automatically stage split tickets, `--chain` blocking each by the one before, then closes the task as `item set --done --split-into`. It reads every notes file before it files any slice.
- **A refused board CLI call is recorded.** The hub's PermissionDenied and PermissionRequest hooks already reach `recordRefusal`; a board CLI call in any form, a compound command holding one included, is now noted as `boardCli` in the board's `data/permission-refusals.json`. No switch shows it; `kickflip doctor` reports it as `/<route> board CLI`, saying whether `~/.claude/settings.json` allows `Bash(kickflip board --site *)`.

Not decided here, the owner's to add: the allow rule and the trusted-repo line themselves. Auto mode refused this build's write of code giving the hub's sessions and the board's builders `--settings` with `Bash(kickflip board --site *)` allowed and an `autoMode.environment` line naming the board's repo trusted, so the exact settings sit in the task's notes for the owner to add by hand or to allow. [Board settings grant a board's session permissions](2026-11-03-1921-board-settings-grant-a-boards-session-permissions.md) keeps grants per board; a rule for the board CLI would be its one exception, since every board's agents call the CLI, which writes only board data through the board's own checks, and a refusal of it stalls the board rather than one task.

Amended 12/18, owner picked "Init asks, doctor checks" for the allow rule: `kickflip init` asks once in its terminal whether Claude Code may run board commands without checks, and on yes adds `Bash(kickflip board --site *)` to `permissions.allow` in `~/.claude/settings.json`, keeping all else there. On no, with no terminal, with the rule already there, or with a settings.json that isn't a JSON object (it says so), it changes nothing. `kickflip doctor` always says whether the rule is there (`settings.json board CLI rule`, optional when missing, with the exact rule in the fix), beside the `/<route> board CLI` line that follows a refusal. `doctor --fix` never adds it: it has no one to ask. The rule's words live in one place, `BOARD_CLI_RULE` in `bin/install.mjs`.

For the MCP server: the server calls the same CLI code, `item split` becomes one tool, and the refusal record carries over unchanged.

Considered:

- an installed `kickflip-board` bin. It would need its own PATH entry and doubles the names; `--site` first is unambiguous, since a board's name is never `--site`.
- the absolute `node <path>/board.mjs` form everywhere. The path differs per host and install, and SKILL.md can't name it.
