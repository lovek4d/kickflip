# One waits list replaces orchestrator and moreWaits on a card

A card kept its first wait as `orchestrator` and the rest as `moreWaits`, and every reader joined them back together
(`[it.orchestrator, ...it.moreWaits]`). The card now has one list, `waits` [{kind, since, picked, next}]
(`domain.mjs`), in the order `orchestratorWaitsOf` gives, with an intake or screen wait put first (`waitFirst`) and a
PR comment's waits last.

- **The shown wait is the first.** A card's status line and the pane's Checking word read `shownWait(it)` (`domain.mjs`,
  `BoardUI.shownWait` in the page): the first wait, but for a PR comment's, which the status line never says.
- **Nothing changes on screen**, in the waits file or on the watcher: `orchestratorWaits` still flattens each card's
  list into one line per wait.
- Supersedes the `orchestrator` and `moreWaits` fields named in
  `2026-11-13-1800-every-wait-is-listed-and-working-is-display-only.md`.
