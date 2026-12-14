# A card reads thinking when worked while the watcher listens

Status: accepted (#1334); amended by [the orchestrator works on one topic, and its line releases it](2026-12-14-2330-the-orchestrator-works-on-one-topic-and-its-line-releases-it.md) (#1651): a pickup reads thinking only on the topic. Amends [thinking shows only while the session's turn holds the wait](2026-12-02-0137-thinking-shows-only-while-the-sessions-turn-holds-the-wait.md).

## Context

That ADR made the turn start only when the watcher exited, so while the watcher listened there was no turn. But the owner's words reach the session mid-task (the PostToolUse hook, `inbox read`), and a terminal prompt is worked with the watcher running. The cards it worked read waiting.

## Decision

- While the watcher listens the turn runs from the watcher's start (domain.mjs `turnOf`). A pickup of a card in it reads thinking on that card: an `inbox read`'s handover or the session's write on it. Other cards read waiting. A write by a builder, planner or reviewer is not the session's and picks nothing up.
- The wake starts a new turn. The watcher writes `woke_at` into watcher.json just before it stamps the wake's events working and delivered (bin/wait-events.mjs), so those stamps are at or after it; `exited_at` alone can't bound the turn, as the stamps come before it. Once the watcher has exited the turn runs from `woke_at`, or from `exited_at` when no event woke it (the session went, the site left, the owner changed). Only the wake path delivers events.
- So a card worked and finished mid-watch reads waiting again at the next wake, unless that wake hands over one of its events or the session writes on it afterwards.
- `picked` is unchanged.
- The session going idle or not listening still ends it (withHub). That the idle reading reaches the board soon enough to end a card's thinking was read in the code (withHub runs over the built board), not run live.

## Consequences

- A card's thinking from a mid-watch read ends at the next wake, not only at the next watcher.
- A watcher record from before this change has no `woke_at`, so an exited one bounds at its exit.
