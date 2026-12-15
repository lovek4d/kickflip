# A Codex build runs Claude's guards as Codex hooks

A Codex agent launched with no hooks: `codex exec` under workspace-write, with network on and approval never. The guards every Claude build has did not apply to it. It could push, run git in another repo, kill other cards' runs, or write files from the shell, and nothing stopped it.

Codex 0.154 runs PreToolUse hooks on its shell tool, under the tool name `Bash`. Their input (`tool_name`, `tool_input.command`, `cwd`, `hook_event_name`) and their deny output (`hookSpecificOutput.permissionDecision: "deny"` with a reason) have the same shape as Claude Code's. So the Codex adapter in `board/agents.mjs` (`codexGuards`) gives Codex the same guard scripts:

- **Every Codex run gets the builder guard** (`hooks-plugin/hooks/builder-guard.mjs`): it refuses push and broad kills in a worktree session, as the host's plugin does for every Claude session ([A builder guard refuses git push and broad kills in builder sessions](2026-11-14-0720-a-builder-guard-refuses-push-and-broad-kills.md)).
- **A card's own build also gets the worktree guard** (`board/builder-git-guard.mjs`). That is the builder, lander or rebase run: role builder, agent main. The guard refuses push and git aimed outside the worktree, and records each refusal on the run's row ([A builder's push and git outside its worktree are refused](2026-12-12-2215-a-builders-push-and-git-outside-its-worktree-are-refused.md)). It also refuses shell writes ([A builder edits with Edit and Write and the guard refuses shell writes](2026-12-13-1340-a-builder-edits-with-edit-and-write-and-the-guard-refuses-shell-writes.md)). Its fifth argument names the agent's edit tool, so a Codex build's refusal says to use `apply_patch`, not Edit or Write.
- **The hooks pass as a config layer of the launch.** They go in as `-c hooks.PreToolUse=[…]`, a TOML inline value built from the same `hookOn` entries the Claude settings use, so nothing is written to `~/.codex` or the worktree.
- **`--dangerously-bypass-hook-trust` comes with them.** Codex runs a non-managed hook only once someone has trusted its exact definition in the TUI. Without the flag, a hook passed with `-c` is skipped silently: a live run without it let `git push` through to git. The hooks are kickflip's own scripts, which is the automation the flag is for.

Checked live on codex-cli 0.154.0 in a scratch repo. With the flag, `git push` was refused with the guard's reason ("Command blocked by PreToolUse hook: A builder never pushes…"). The tests launch a fake `codex` and run each hook command from its argv the way Codex does: through the shell, with the hook input on stdin.

What it does not cover:

- **No PermissionDenied line.** Codex has no auto mode, so there is no denial hook to show its refusals. The worktree guard still records its own git refusals on the run's row.
- **Edits are not limited to the worktree.** Claude builds get Edit and Read allow rules for their worktree. Codex's sandbox is the limit instead: the worktree, the site folder and the repo's `.git` are writable. The site folder is writable so the board CLI can write it. So `apply_patch` could edit the board's data files there, which the Claude plugin's board-data gate refuses.
- **A run that is not a card's own build gets only the builder guard.** This matches Claude, whose helpers and planners rely on auto mode. A Codex helper has no auto mode, so it can still write files from the shell or run git in another folder.
- **As with Claude, it guards against slips, not evasion.** A push from inside a script the agent runs is not seen.

Considered:

- A git wrapper or pre-push hook in the worktree. It would cover push only, and `--no-verify` skips a pre-push hook.
- A check at hand-back. It runs after the push has already happened.
- Codex's execpolicy rules. They can forbid a command prefix, but they cannot read where git is aimed or what a shell line writes.
