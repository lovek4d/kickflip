# A refused start returns the card to ready

Superseded in part by [only the pull starts a ready task](2026-12-26-0430-only-the-pull-starts-a-ready-task.md): no tap starts a held, blocked or slotless card, and a start that finds its task blocked leaves it ready, unbumped.

Superseded in part by [a busy host holds only builder agents and heavy work](2026-12-29-0510-a-busy-host-holds-only-builder-agents-and-heavy-work.md): a bumped card starts on no busy host.

Superseded in part by [a held start is no refusal in any lane](2026-12-30-2204-a-held-start-is-no-refusal-in-any-lane.md): a hold refuses no task past Todo either.

T-245 and T-503 were pulled and their starts refused. They came back to Todo still reading "reading", which `pullOf` doesn't pull, so they sat until the owner tapped Implement.

- **The phase comes back with the lane.** A start that refuses after marking the card (`startBuilder`'s worktree failure) restores `phase` with `lane` (`restoreLane`), so a card pulled from ready is ready again.
- **A refusal blocks the pull, not the card.** `pullOf` leaves a Todo card whose newest line is its refused start (`refusal`) until a later line clears it, so a refusal can't loop.
- **`builder pick` clears it.** On a Todo card with a refusal, `builder pick` adds a `refusal-cleared` line, and the next pull takes the card. A retitle (`item set --title`) clears one the same way, as the pull's title refusal had no other clearing line.
- **A hold refuses no Todo card** (amended 12/04, the owner on T-1027: "A busy host or a pause leaves it ready for the next pull"). A pull or an Implement tap that meets a busy host or a pause, whether when the tap is read or when the build's start reads the gate again, writes no refusal: `startTappedBuild` leaves the card ready (a tapped card that wasn't ready yet is made so, and an earlier refusal is cleared), the pull doesn't mark it pulled, and a later pass takes it once the hold lifts. A real fault still refuses, a bad title among them while held. A refusal line a hold wrote (its `hold`, [a command's result is read from its exit code and JSON](2026-12-21-0140-a-commands-result-is-read-from-its-exit-code-and-json.md)) no longer stands, so no `builder pick` is needed. A tap on a blocked card still bumps it, and so does one with every implementer slot taken, a held card left ready too: it waits for a slot like any card and starts first when one frees, on a busy host as any bumped card does, while a pause still holds it ([a bump passes only a busy host, on every start](2026-12-02-2210-a-bump-passes-only-a-busy-host-on-every-start.md)).

