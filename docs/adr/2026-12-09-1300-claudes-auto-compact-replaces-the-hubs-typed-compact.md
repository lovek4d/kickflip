# Claude's auto compact replaces the hub's typed /compact

The owner, on the herdr comparison: "And why do we still compact? We can drop that in favor of Claude auto compact (checked at doctor)". [A board session compacts before its context fills](2026-11-03-1823-a-board-session-compacts-before-its-context-fills.md) added the hub's typed `/compact` as a backstop beside `autoCompactEnabled`. Since then an idle session restarts fresh once its prompt cache lapses and a cold resume past 150k starts fresh, so the backstop covers only a setting doctor already enforces.

- **Dropped:** `compactFullContexts`, its call on the hub's session check, `compact-state.json`, and the tmux `send-keys` typing they were the last user of.
- **Kept:** `kickflip init` and `doctor --fix` turn `autoCompactEnabled` on, and doctor's `settings.json autoCompactEnabled` item reports it. That is the guarantee.
- **Kept:** the sidebar's **context full** reading (`hub/usage.mjs` `contextFull`), the visible red for a session that is stuck anyway.

Supersedes the third bullet of the 2026-11-03 ADR (the hub types `/compact` into the hub board's pane, once per fill).
