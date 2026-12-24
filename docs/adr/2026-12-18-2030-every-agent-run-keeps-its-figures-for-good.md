# Every agent run keeps its figures for good

Status: accepted, 2026-12-18 (#1742)

## Context

What an agent run cost, how long it worked and how it ended was only in its log, which is
[deleted after 7 days](2026-12-01-2200-run-logs-and-land-taps-keep-7-days-and-a-live-run-keeps-its-log.md). A resume or a restart also replaces the log its record names, so a task's earlier runs were lost sooner. Nothing could
say what a week of builds cost, or how many of them crashed.

## Decision

- **Each run is one entry in `runs` on its record** (`stored.d.ts` `RunFigures`): cost, tokens, working time, start,
  end and how it ended. It is a list, since a record outlives a run. Planners, reviewers, helpers, landers and rebase
  runs are runs too, each by its role. No sweep touches it, and it stays on this Mac.
- **A run is written down once its process is gone**, not as its record closes: the log's last result event comes after
  the run's `builder done`. `data/open-runs.json` holds each launched run until then, by its log's name. The board's
  minute settles it, and so does the next launch or start on the record, before it takes the session over
  (`run-figures.mjs`).
- **Cost is the sum of `model_usage_since_last_result`** over the log's result events. `total_cost_usd` is the
  session's running total, which a resume carries on, so adding it up counts turns again. Working time is the sum of the
  results' `duration_ms`. A log with no result has an unknown cost, stored as null and reported apart, never as zero.
- **How it ended** is read from the log and the record: a clean last result is finished, an error failed, with its
  words. A run the board or the orchestrator stopped is stopped. With no result, a run whose record was closed before its process went
  was stopped with its card, and one whose record was open crashed. A Codex log holds no result, so its closed record
  says finished, with the cost unknown.
- **The orchestrator's cost is an estimate by day**, in `data/orchestrator-usage.json` (`orchestrator-usage.mjs`). Its
  one session runs for weeks and its transcript holds tokens but no price, so the tokens are priced from a table in the
  code. One call is several lines with the same usage, so a message id counts once. Each read goes on from where the
  last stopped, since the file passes 700 MB. Helpers it started itself have transcripts of their own and are left out.
  A model with no price in the table counts as unpriced.
- **`figures` reports them** by day or week, for one board or all, as text or JSON. A run counts on the day it ended.
  `figures.mjs` holds the period, the boards and both outputs; a figure is one entry in its list.
- **The runs whose logs still exist are filled in once**, by the `run-figures` migration. A log no record names goes to
  the task whose worktree on that board it ran in.

## Consequences

- A run that ended while its board's server was off for longer than logs are kept has an entry with nothing known but
  its times.
- A log no record names, from a run outside a task's worktree, such as an earlier planner's, isn't filled in.
- The estimate's prices need a new line when the orchestrator moves to a new model; until then its calls show as having
  no known price, until [A day with unpriced calls is counted again when a price is added](2026-12-23-2359-a-day-with-unpriced-calls-is-counted-again-when-a-price-is-added.md).
