# A running run's row is pinned to the bottom of its thread

Status: accepted (lovek4d/kickflip#1937)

Amends [A run is one line and its notes open in the reader sheet](2026-12-07-1557-a-run-is-one-line-and-its-notes-open-in-the-reader-sheet.md).
Amended by [One line is an agent's whole run, from its brief to its end](2026-12-26-0230-one-line-is-an-agents-whole-run-from-its-brief-to-its-end.md):
a run has no started line, only a resumed section has one, and the row is pinned from its brief on.

## Context

A run's line stayed where it began, so after a few messages the live line had scrolled away, and in a long thread it
could sit behind Show more. The owner: "maybe the started line can stay where it was but the running section stays
pinned to the bottom of the thread until it is finished?" Asked where the line stays once the agent finishes, they chose
where it finished.

## Decision

- **A started line stays where the run began**: "<agent> · started · <time>", quiet, with no count and no notes link. A
  resumed section's reads "<agent> · resumed · <why> · <time>".
- **While the run runs, its row is last in the thread**, under every message, those not yet picked up included. Several
  draw in start order. The row always draws, whatever the window starts at, and takes no part in Show more, the window's
  top edge or unread marks.
- **Once the run is over, by any end, the row stays at the time it ended**, its newest line's. It counts in the window
  and in unread marks by that time, so a run that died is unread as its fault line is.
- **The started line is left out when the finished row would draw right under it**, so a run with nothing between
  reads as one line. A run with only its start stored keeps one row there.
- **The page decides**, from the `running` `threadOf` already gives; no stored data changes.

## Consequences

- A run waiting on the orchestrator has ended, so its row is not pinned.
- An ended run whose subagent still runs reads running where it ended.
