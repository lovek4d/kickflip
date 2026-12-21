# A failing Slack send is given up

A send that failed was handed to every connector run, forever. A status reaction on a message Slack could no longer find
went out each minute, and the connector, shown the send's log label beside the reaction, posted that label into a
reviewer's DM as the owner (issue lovek4d/kickflip#1630).

## Decision

- Every send the hub owes counts its failures, whether it sits in the queue or is derived afresh each run (replies,
  status reactions, digests, links, PR reactions). After 5 it is given up, and at once when the connector's
  answer gives its `reason` as `message-not-found` or `already-reacted`
  ([a command's result is read from its exit code and JSON](2026-12-21-0140-a-commands-result-is-read-from-its-exit-code-and-json.md)). The counts and the given-up ids are one file, `~/.claude/kickflip/slack-failures.json`, so no
  board's records need a new field per kind of send. A posted send is forgotten; a queued one given up leaves the queue
  and the file.
- A failure in a run that answers `unreachable` counts for nothing: the connector failed, not the send.
- A send that would reply to a given-up one goes with it, so it never posts outside its thread.
- Giving up writes one line in the hub log, and for a task's reply or status reaction one line on the task. The task's
  later replies then go.
- `slack skip <send id>` gives one up by hand.
- The connector is handed no send's label (`what`), and is told that a react item only reacts and that a failed item
  posts nothing in its place.

Amends [Slack goes through Claude's Slack connector, once a minute](2026-12-04-0800-slack-goes-through-claudes-slack-connector-once-a-minute.md),
under which a failed send goes again on every call.
