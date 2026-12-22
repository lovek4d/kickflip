# A builder start keeps the words waiting for its run

Status: accepted, 2026-12-22 (lovek4d/kickflip#1820)

## Context

Between the board's launch of a build and that build's `builder start`, the record is open and the run counts as live, so `builder resume` stores its words as news on the record ([A live run never carries a rerun mark](2026-12-22-0320-a-live-run-never-carries-a-rerun-mark.md)). The start then writes a fresh record over it, which dropped the news: the words reached nobody, while the thread said they were passed to the builder.

## Decision

- A start takes the news of the record it writes over when that record is open, or closed with a rerun mark, whose resume the start takes the place of.
- The agent's own start prints the words in its reply, so they are in the builder's first turn.
- A dispatch, which runs before the agent, keeps them on the new record for that start.

## Considered

Keeping the news on the record for the builder's next command. The launch brief is already written and the news hook's pointer may not exist yet, so the words would wait for the first progress report.
