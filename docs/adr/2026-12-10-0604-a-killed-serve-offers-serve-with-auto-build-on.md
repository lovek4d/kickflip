# A killed serve offers Serve with Auto-build on

Superseded by [a task serves only on its button](2026-12-21-1655-a-task-serves-only-on-its-button.md): Auto-build is gone, so every task whose serve isn't running offers Serve.

Killing a card's serve on a board with Auto-build on left the card with no button: Kill shows only while the serve runs or is up, and [only the owner or Auto-build starts a card run](2026-11-02-1806-only-the-owner-or-auto-build-starts-a-card-run.md) hides Serve while Auto-build is on. [A card's serve stays up while its worktree does](2026-11-12-0112-a-card-serve-stays-up-while-its-worktree-does.md) has Auto serve leave a killed card alone until its head moves, so nothing could start that serve again (lovek4d/kickflip#1490). This amends the Auto-build rule of the first ADR.

- **A killed card's try state says so.** The board's snapshot carries the hub's `killed` mark from `data/try.json` to each card's try state as `killed` (`board/domain.mjs`).
- **Serve shows on a killed card whatever Auto-build says.** With Auto-build on, a card whose serve was killed shows Serve. It still needs a build script and a branch with changes, as with Auto-build off. Once the serve runs again the card shows Kill.
- **The tap serves the killed commit.** Serve goes through `POST /api/try` to the hub's `/_hub/build`, which serves the worktree's head and drops `killed`. Until the head moves, that head is the commit the kill recorded.
- **Other cards stay as they were.** With Auto-build on, a card never served, or one whose serve failed, still shows no Serve: Auto serve starts or retries it at its next head.

Considered:
- Serve on every card with Auto-build on: the earlier ADR's reason holds for a card Auto serve will start itself, and a button there would race the tick.
