# Slack read calls are form-encoded

The Slack client (hub/slack.mjs) sends users.list, emoji.list, search.messages, conversations.history and
conversations.replies as application/x-www-form-urlencoded and every other method as JSON. Slack reads a read method's
arguments only from form encoding or the query string, so a JSON search.messages arrived with no query and answered
invalid_arguments: intake never filed anything. The test Slack (shared/test-helpers.mjs) now drops a JSON body sent to
a read method, so the same mistake fails there.

Superseded by [Slack goes through Claude's Slack connector, once a minute](2026-12-04-0800-slack-goes-through-claudes-slack-connector-once-a-minute.md): the hub calls no Slack API itself.
