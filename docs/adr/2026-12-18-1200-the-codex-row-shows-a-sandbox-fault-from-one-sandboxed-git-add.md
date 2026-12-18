# The Codex row shows a sandbox fault from one sandboxed git add

Codex's sandbox changes which paths it protects between releases: one release broke a builder's `git add` silently, and the only sign was a stuck build.

The Codex readiness row (`hub/readiness.mjs` codexWithSandbox) therefore runs one `git add` in a scratch worktree, through Codex launched with the arguments a builder gets (`board/agents.mjs` codexLaunch). It is a check the owner sees, not a gate. It runs only while Codex is usable and the hub's Codex setting isn't Off, and its verdict is kept per Codex version; a fresh check looks again.

The verdict is a stored fact: whether the probe file is in the scratch index afterwards, never what Codex printed ([Workflow logic reads stored fields, never free text](2026-12-15-1538-workflow-logic-reads-stored-fields-never-free-text.md)). The refused path the row names is the index lock the add must write, known from git, not read out of Codex's output.

A fault shows as the Codex row's fault, naming the Codex version and that path. It changes the row only: who builds is unchanged, since the pick and the setting in effect follow the install and login check (codex.mjs codexStatus).
