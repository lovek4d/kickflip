# A PR GitHub hasn't read yet keeps its card In Review

Status: accepted, 2026-12-15 (#1664)

## Context

A report from a board with PRs on and the draft kept: `builder verified` opened draft PR N, and the card read "Moved to
In Review: PR N opened", then 0.2 s later "Moved to In Progress: Claude acts next". The board then launched a lander,
which pushed to PR N and bounced the same way. It relaunched that lander once, then put the exited-twice line on the
card, leaving the orchestrator a stale wait for a land that had already gone through.

The lander's own record was not the cause. A push to a card's open PR closes every record of the card, the lander's
`agents/<id>@lander.json` included, through `item set --pr`'s close.

The cause was the lane. Until the board's poll reads a PR, as with any PR just opened, the card's `pr` is null.
`laneOf` read that as no PR at all, so the card fell to Todo, and buildBoard's started rule lifted it to In Progress.
The server's lane settle then wrote the move. On In Progress, the verified build, closed without a hand-back and with
the finish's landing line last on the thread, reads as a build left in Landing
([A verified build left in Landing lands again](2026-12-10-0530-a-verified-build-left-in-landing-lands-again.md)), so
the land pass launched a lander for a land that had finished.

## Decision

- **A card stored In Review on PRs GitHub hasn't read yet stays In Review** (lane-of.mjs `laneOf`), where its PR's
  opening put it. The poll's read then places it as before: an open PR In Review (red CI on a PR the board marks ready
  goes back to Claude), merged or closed Done. A card stored in another lane keeps its old reading: with its PRs
  unread it reads as one with none.
- A run that changes code still moves the card to In Progress, and a reopened card still leaves Done as before.
- `laneOf` moves out of domain.mjs into its own module, which keeps domain.mjs under its size ceiling.

## Consequences

- A verified build's PR finish (`builder verified`'s, or a lander's push to the open PR) leaves the card In Review. The
  land counts as finished: no land pass lists the card, and the landers.json entry is dropped once its lander exits.
- A card stored In Review whose PR the poll never reads (its repo unreachable, say) waits there rather than moving to
  In Progress.
