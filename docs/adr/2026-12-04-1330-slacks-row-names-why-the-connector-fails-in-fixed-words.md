# Slack's row names why the connector fails in fixed words

A call that reached no Slack tools answered `unreachable` with Haiku's own prose, and Slack's row quoted it: "Claude's Slack connector didn't answer: No Slack tools are available in this session. My tool list has none, and a ToolSearch for Slack returned no matching tools. Nothing was sent or searched." The owner: "this should just say \"not ready · Slack connector not found\"".

## Decision

- `unreachable` is one of fixed words, held to them by the answer's schema (`hub/slack-connector.mjs` `SLACK_UNREACHABLE`): `not-found` when the call has no Slack tools, `refused` when Slack refuses them (signed out, not connected). The call throws the word, and `slack-call.json` keeps it as the error.
- Slack's row, the wait line of the review sends, the push for the first failure and Hub › Slack say "Slack connector not found" or "Slack connector refused" for them. The row's fix line stays, since it says how to mend either.
- Any other failure (`claude -p` itself failing) is quoted as before: "Claude's Slack connector didn't answer: <error>".

Amends [Slack goes through Claude's Slack connector, once a minute](2026-12-04-0800-slack-goes-through-claudes-slack-connector-once-a-minute.md).
