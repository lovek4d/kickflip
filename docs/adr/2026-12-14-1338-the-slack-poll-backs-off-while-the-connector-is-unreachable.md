# The Slack poll backs off while the connector is unreachable

Superseded in part by [a bell pushes every change on its task, and little else pushes](2026-12-20-2050-a-bell-pushes-every-change-on-its-task-and-little-else-pushes.md): an outage pushes nothing, so no call is timed to a push.

From 12/10 to 12/14 every connector run failed, nearly all as not-found, and the hub ran a Haiku session about every 45 seconds for a connector Claude didn't have. Only reconnecting Slack in claude.ai mends that, so calling more often does nothing.

## Decision

- A call that answers `unreachable` (not-found or refused) is a miss. After a few misses in a row the wait between calls doubles from a minute, up to 15 minutes (`hub/slack.mjs` `slackNextTry`). A call that throws (`claude -p` failing) neither counts nor resets, and a send that fails in a call that reached Slack counts nothing.
- The first call that reaches Slack brings back the minute.
- While backed off, a new send doesn't start a call early: it goes with the next one.
- Until the outage is pushed, a call is never later than the push's 10 minutes, so the fault push keeps its time.
- The misses live in `slack-call.json` with the outage, so a hub restart keeps the backoff.
- Hub › Slack says when the next try is, and has Retry: it calls at once. A retry that fails adds no miss, so the backoff goes on from where it was.

The hub can't see a reconnect except by calling, so without Retry the connector is picked up within 15 minutes. Opening Slack's row or its pane calls nothing.

Amends [Slack goes through Claude's Slack connector, once a minute](2026-12-04-0800-slack-goes-through-claudes-slack-connector-once-a-minute.md).
