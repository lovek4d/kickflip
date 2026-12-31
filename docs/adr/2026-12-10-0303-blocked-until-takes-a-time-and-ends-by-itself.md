# Blocked-until takes a time and ends by itself

Amended by [a block with text asks when it ends, and one without just unblocks](2026-12-30-1700-a-block-with-text-asks-when-it-ends.md): the time is stored in `block_time`, whoever set it, it can be a length such as `3h`, and a condition has a time of its own at which the orchestrator checks it.

Issue #1358. Two flags blocked a task until something: `--blocked-until "<condition>"` stored words that nothing
cleared but the orchestrator, and `--pick-up-at <time>` stored the owner's own block (`held` and `pick_up_at`,
[the owner's hold is a block](2026-11-15-2230-the-owners-hold-is-a-block.md)), which ended by itself. A timed gate the
orchestrator set read as if the owner had blocked the card ("by the owner"), and the skill steered such a gate to a
condition plus a note. The owner asked why the two weren't one flag.

## Decision

- **`--blocked-until` takes a condition or a time.** A value matching an ISO time (`hub/duration.mjs` `AT_RE`, the
  host's local time unless it names an offset) is stored in `blocked_until` as UTC (`cards.mjs` `untilOf`); a past or
  impossible time is refused, so a typo can't start a card at once. Any other words stay a condition, cleared by hand
  with `--blocked-until ""` as before. `item add` takes it too.
- **A timed blocked-until is the orchestrator's block, not the owner's.** It leaves `held` alone. The board reads it
  (`domain.mjs`, `hub-lines.mjs` `timedUntil`) as `blockedUntil` worded "Fri, 12/11, 9:00 AM" (`timeWords`), so the
  footer, the block words and the Blocked by chip read "blocked until Fri, 12/11, 9:00 AM", and as `blockedUntilAt`,
  its time.
- **It ends as a pick-up time does.** The server's minute check (`server.mjs` `checkPickUps`) takes both the owner's
  block's time and `blockedUntilAt`. `cards.mjs` `pickUp` writes the "Unblocked: its block until … ended" line, drops
  the block the time belongs to (`blocked_until` and a reason nothing else holds, or the owner's `held`), and runs the
  block-ended step with its `until` unless another block still holds the card, so
  [a pick-up time ending on a Todo task opens a wait](2026-12-10-0201-a-pick-up-time-ending-on-a-todo-task-opens-a-wait.md)
  covers it the same way.
- **`--pick-up-at` goes**, from `item set`, `item add` and their MCP tools. The owner's timed Block keeps `held` and
  `pick_up_at`, written by the board server from the owner's `card-hold` tap, which never went through the flag.

## Consequences

- SKILL.md: work pending an outcome or a known time stays blocked with `--blocked-until <condition|time>`, within the
  skill's word cap, so no hold and note stands in for a timed gate.
- The Blocked by chip shows the worded time. The owner replacing it with any words, the same words included, stores a
  condition, which no longer ends by itself; an ISO time typed there is a timed block as the flag's is.
- Supersedes the `--pick-up-at` parts of [a card can be held until a time](2026-11-02-1727-a-card-can-be-held-until-a-time.md)
  and the "a time as a block's condition" exclusion in
  [nothing waiting on the orchestrator is missed](2026-11-05-2358-nothing-waiting-on-the-orchestrator-is-missed.md).
