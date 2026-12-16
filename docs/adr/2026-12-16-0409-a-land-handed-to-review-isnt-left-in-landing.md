# A land handed to review isn't left in Landing

Status: accepted, 2026-12-16 (#1674)

## Context

A verified build left in Landing lands again
([A verified build left in Landing lands again](2026-12-10-0530-a-verified-build-left-in-landing-lands-again.md)): an
In Progress card whose newest build closed verified, with no hand-back mark and the landing line last on its thread.

A land that opened a PR, pushed to the card's open one, or pushed a branch for its merge leaves the same records and
the same last line. It has finished, though: it went to review, not to main. Should such a card's stored lane read In
Progress again, as red CI on a ready PR can make it, the land pass launched a lander for it.

## Decision

- **A card stores when a PR or a pushed branch was last handed over** (`handed_over_at`, which `item set --pr` and
  `--pushed` write, the finish's own handovers among them).
- **`landLeftAt` skips a card handed over since its newest build's verification.** A build verified after the handover,
  such as a fix run's, is read as before, so a land of it that stops partway still lands again.
- `markedMerged` moves to `shared/card-prs.mjs`, which keeps cards.mjs under its size ceiling.

This corrects the earlier decision's "Handing over … move the card out of In Progress, so they stay out": red CI or a
stored lane can bring the card back.

## Consequences

- A red ready PR whose land went to it gets no lander and no wait on a check: it gets a CI fix run.
- A card handed over before `handed_over_at` was written has none, so it reads as before until its next handover.
- A build resumed on a card after its handover, closed with `--next` in Landing before any new verification, isn't
  relaunched by the board.
