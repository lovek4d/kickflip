# A day with unpriced calls is counted again when a price is added

Status: accepted, 2026-12-23 (lovek4d/kickflip#1957)

## Context

The orchestrator's cost is estimated from its transcript with a price table in the code
([Every agent run keeps its figures for good](2026-12-18-2030-every-agent-run-keeps-its-figures-for-good.md)). The
orchestrators moved to a model the table lacked, and its calls counted as unpriced. A day keeps only summed tokens, not
their models, and a read goes on from where the last one stopped, so adding the price alone left those days short.

## Decision

- The usage file keeps `priced`, the models that had a price when it was last written. A read that finds another list
  counts the days with unpriced calls again, from every session's transcript up to where it was read.
- A day is replaced only when the recount holds the same calls and tokens. A day whose transcript is gone or written
  anew stays as it is.
- Prices are Anthropic's published ones. They reproduce the `costUSD` that run logs record for each model, apart from web
  searches, which are billed per search.
- Haiku 5.5's price rises for a call whose prompt is over 100k tokens, so a price may carry a `long` one.
- No test can name the next model: the board asks for a model by its alias (`opus`, `sonnet`), and Claude Code picks the
  id. A new model still shows as calls of no known price, and no day is lost for adding its price late.

## Consequences

- A change to a price alone, with the same models, recounts nothing.
- The first read after a new model reads each session's transcript whole, once.
