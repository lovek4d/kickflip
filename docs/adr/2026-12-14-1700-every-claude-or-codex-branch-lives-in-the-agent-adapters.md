# Every Claude-or-Codex branch lives in the agent adapters

#1650. [One adapter launches Claude or Codex](2026-11-05-0128-one-adapter-launches-claude-or-codex.md) said callers pass an agent's kind and never branch on it. [One run-log module reads every agent's log](2026-12-09-1844-one-run-log-module-reads-every-agents-log.md) gave each kind a log adapter. A review for #1649 found the seam leaking anyway. Resume, whether a run resumes, which log adapter and subagents a run reads, the model a kind takes, the usage gate, and the land hold each checked `kind === 'codex'` or `'claude'` outside the adapters. The Claude hook settings were built in `hub/sessions.mjs` and `board/denials.mjs`.

## Decision

- **The adapter has two halves, one per load cost.** `board/agents.mjs` `AGENTS` is the launch: each kind's binary and command line. It now also builds the Claude hook settings: `denialHookSettings` and `guardedHookSettings`, which a headless run gets, and `BG_SETTINGS`, which every orchestrator session the hub starts or resumes gets (PermissionRequest to the phone, PermissionDenied, Stop). `shared/run-log.mjs` `ADAPTERS` is everything the board reads about a run of each kind. That covers its session line, its steps and subagents, whether it resumes, the model it takes (`opus` for Claude, none for Codex), and whether a usage gate pauses it, with the pause's words. The run facts sit in `run-log.mjs` because `runs.mjs`, `domain.mjs`, `usage-gate.mjs` and `snapshot.mjs` already load it, and it imports only node built-ins. `agents.mjs` brings in the launch path, which [the board CLI loads only what its command runs](2026-12-09-2100-the-board-cli-loads-only-what-its-command-runs.md) keeps out of most commands.
- **A record's kind reads through `adapterOf`.** A Codex build or lander reads through Codex's adapter. Every other kind reads through Claude's, because it runs as Claude: a planner, reviewer, helper, install run, or a record with no kind. `providerOf`, which reads a legacy `opus` or `sonnet` kind as `claude`, moves to `run-log.mjs` beside it. `resumes(kind)` is true only for a provider's kind whose adapter resumes, so a planner's record stays no build to resume, as before.
- **Callers enumerate the adapters, not the kinds.** The snapshot's land-hold words and host-hold kinds, the launch state's `pausing` map, and `builder start`'s accepted `--kind` words come from `Object.keys(ADAPTERS)`.
- **`shared/agent-seam.test.mjs` holds the line.** It fails a kind compared with `claude`, `codex`, `opus` or `sonnet`, a list or map naming both kinds, or a hook-settings block outside the two adapter files. The exception is `bin/install.mjs`'s write of the host's `settings.json`, which is host setup, as is the plugin's `hooks.json`.

## Left as they are

- **The SubagentStop builder-stop hook stays in `hooks-plugin/hooks/hooks.json`.** It closes builder records that an orchestrator's subagent left open, and an orchestrator can be a session the owner started by hand, which carries no settings from the hub. So it can't move into a launch's settings.
- **The in-loop hooks (watcher-stop, board-messages) stay Claude CLI hooks.** So do the watcher's board logic and the one-shot Haiku calls (`router.mjs`, `slack-connector.mjs`). See #1649.
- **`builderPick` chooses a kind.** It is the policy that picks between the adapters, not a branch on one.
- **`kind ?? 'claude'` defaults stay.** A record written with no kind ran as Claude.

## Consequences

- A third kind is a new entry in each half, `AGENTS` and `ADAPTERS`. No caller changes. The seam test names any caller that would need one.
- `hub/sessions.mjs` imports `BG_SETTINGS` from `board/agents.mjs`, which imports `claudeBin` back from it (`claudeEnv` and `inherited` come from `hub/claude-login.mjs`, each adapter's `env`). Neither side reads the other's binding while it loads, so the cycle is safe.
- The tests that read `BG_SETTINGS` or the denial settings now import them from `board/agents.mjs`.
