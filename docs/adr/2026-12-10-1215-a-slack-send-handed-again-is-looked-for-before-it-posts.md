# A Slack send handed again is looked for before it posts

A connector call that posted part of its batch and then failed recorded none of it, so the next call posted every one of those messages again. It happened two ways: the call answered `unreachable` (its Slack tools failed part way) and the connector threw before handing back its `sent` list, or the call timed out after it posted and its whole answer was lost (issue lovek4d/kickflip#1384).

## Decision

- A call that answers `unreachable` returns its word with its `sent` and `failed` lists, and doesn't throw it. The poll records each send the call posted, and only then treats the run as failed: Slack's row turns red, and the push goes out after 10 minutes down, as before.
- The poll remembers, per send still owed, the Slack ts of the first run that was handed it. A send handed again carries that ts as `since`. Before posting it, the call reads where it would go (its thread, or the DM) from `since` on. A message there posted by the owner's account, whose text matches the send's exactly once leading and trailing whitespace is trimmed, counts as the send's post: the call records it in `sent` and posts nothing. That catches the case where a call timed out and lost its answer.
- No marker goes in the posted text. Slack has no hidden text that the connector can both write and search, so a send id would show in every message the owner sends. The bound is time, not a marker: words the owner posted before the send was first handed don't match, so sending the same words again on a later day isn't skipped.
- `since` is the time of the first run, not the time the send was queued. Only the queue's sends record when they were queued, and no send can post before a run is handed it. A send's first try carries no `since`, so it reads nothing extra.
- Reactions carry no `since`, because a reaction that is already there already counts as added.
- The poll keeps the first-run times in memory. After a hub restart a send's next try carries no `since`, so a call that lost its answer just before a restart can still post that send again.

Amends [Slack goes through Claude's Slack connector, once a minute](2026-12-04-0800-slack-goes-through-claudes-slack-connector-once-a-minute.md) and [Slack's row names why the connector fails in fixed words](2026-12-04-1330-slacks-row-names-why-the-connector-fails-in-fixed-words.md), whose call threw the word.
