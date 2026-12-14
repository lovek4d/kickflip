# The Codex hook line says what to do itself

The `pick` line of `hooks-plugin/hooks/codex-share-auto.mjs`, printed while the hub's Codex setting is auto or always, told every session to read `~/.claude/skills/codex-share/SKILL.md`, a file kickflip doesn't ship or install (issue #1639). The line now carries the whole instruction: run `builder pick` before each build and start the kind it picks.

Shipping a codex-share skill was the other way. It wasn't taken: `builder pick` and `builder start` already decide and enforce which kind builds.
