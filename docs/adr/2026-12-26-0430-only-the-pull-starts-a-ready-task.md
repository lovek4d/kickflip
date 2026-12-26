# Only the pull starts a ready task

lovek4d/kickflip#2106. Supersedes [a Build tap starts the build in the board server](2026-11-03-0219-a-build-tap-starts-the-build-in-the-board-server.md), and in part:

- [Todo has no queue](2026-11-05-0802-todo-has-no-queue.md) and [the implementer limit counts cards In Progress](2026-11-13-1126-the-implementer-limit-counts-cards-in-progress.md), on the tap that bumps a blocked task or one with no free slot;
- [Held only stops the automatic pull](2026-11-05-0500-held-only-stops-the-automatic-pull.md), on Implement taking the hold off;
- [A refused start returns the card to ready](2026-11-16-0500-a-refused-start-returns-the-card-to-ready.md), on what a tap does to a held, blocked or slotless card;
- [A card reads starting from its tap, with one dispatched mark](2026-11-03-1718-a-card-reads-starting-from-its-tap-with-one-dispatched-mark.md), on the mark `tap`;
- [A slow tap is recorded under its sendId before its work starts](2026-12-22-1232-a-slow-tap-is-recorded-before-its-work-starts.md), on `card-build`.

## Context

The owner's Build tap, `card-build`, started a build past the ready gate, lifted the owner's own block and bumped a task it could not start. No page has sent it since November: Start stages the task, the orchestrator readies it and the pull starts it. The board server still took the tap, and tests started their builds with it, so they tested a way in that nobody used.

## Decision

- **The board starts a Todo task's build only by its pull**, and every build start asks the ready gate (`board/ready-gate.mjs`).
- **A start that finds its task blocked waits** (`startWaits` in `board/runs.mjs`): the owner blocked it after the pull read the board, or an Unblock left another block on it. It writes "Start blocked: it is blocked by …" and leaves the task where it was. It lifts no block and bumps nothing.
- **A record the board opens is marked `hub`.** The mark `tap` is gone.
- **An older page's `card-build` answers 400** with "This page is out of date, so nothing started. Reload it, then tap Start.", which the page shows. The board records an event of a kind it doesn't know and answers 200, so without its own refusal the tap would look taken and do nothing.
- **Tests start builds through the pull**, with `pullBuild` (`board/pull-build.mjs`).

## Considered

- Refusing every kind the board doesn't know: a site's own page may post kinds of its own, which its session reads.
- Refusing a blocked start as a fault: the pull leaves a refused task until `builder pick`, so a block that ended would not start it.
