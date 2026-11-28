# A close leaves an unanswered message waiting

Tapping Done on a card with an owner message the orchestrator hadn't answered dropped its reply wait: `ownerWordOf`
counted only messages after the card's close, and `threadOf` marked every earlier message answered (`clearedAt`).
The same close, a merge included (it takes the PR's merge time), did it to a Slack message.

The owner (11/28): only the messages Claude hadn't replied to still wait after a close, since the card's previous close.

- **Bound.** A close from `CLOSE_KEEPS_WAITS_FROM` (domain.mjs) on answers only the messages from before the card's
  previous close (`closeBound`): its last reopen, or none if it was never reopened. A move to Done deletes `reopened_at`,
  so `placeIn` keeps it as `last_reopened_at`. A message after that bound is answered as on an open card: by a reply, an
  orchestrator line or action after it was handed over, a link or a no-reply mark.
- **Cutoff.** A close before `CLOSE_KEEPS_WAITS_FROM` keeps the old rule, answering every message before it, so no card
  closed earlier shows a wait it never had. The constant is a time after which the code has landed.
- **Slack.** A Slack message follows the same bound, and a Done card shows its `slack` wait beside `reply`.

Amends [a card owing nobody, or with the owner's word last, waits on the orchestrator](2026-11-15-1600-a-card-owing-nobody-or-with-the-owners-word-last-waits-on-the-orchestrator.md) ("since the card last closed") and [every Slack message on a task waits on a reply](2026-11-24-2300-every-slack-message-on-a-task-waits-on-a-reply.md) (the close ends one only before the cutoff or before the previous close).
