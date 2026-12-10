# Each Slack connector run logs one line

## Context

The hub reaches Slack through one headless call to Claude's Slack connector a minute
([Slack goes through Claude's Slack connector once a minute](2026-12-04-0800-slack-goes-through-claudes-slack-connector-once-a-minute.md)).
`slack-call.json` keeps only the latest outcome, and the poll logs only the first failure of a streak, so how often the
connector fails could not be measured.

## Decision

Each connector run appends one line to `~/.claude/kickflip/slack-runs.jsonl`: `start`, wall `ms`, sends `handed`, sends
`done`, `asks` found, `threads` read, `outcome` (`ok`, `unreachable` when the call answered with no working Slack tools,
`error` when it threw), the raw `unreachable` word, and the thrown `error`. A run that never reaches the call (nothing
was gathered) logs nothing.

The file keeps the last 7 days: each append rewrites it without the lines started more than 7 days before the new one.
At one run a minute that is about 10,000 lines, small enough to read and rewrite each minute.

Hub › Integrations › Slack reads the runs of the last 24 hours (`slack.mjs` `slackFailureRate`) and shows "N of M runs
failed in 24 hours (x%)": on the Integrations row while the connector answers (a red row's words are also what waiting
features quote, so they stay as they are), and in the Slack modal in every state. Any outcome but `ok` counts as
failed. With no run logged in that window, no rate shows.

## Consequences

- Flakiness is a number the owner can read without the hub log.
- The cadence and what the call reads are unchanged; tuning them is separate work.
