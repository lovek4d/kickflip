# The degraded permissions sheet is removed

[Slack goes through Claude's Slack connector, once a minute](2026-12-04-0800-slack-goes-through-claudes-slack-connector-once-a-minute.md) dropped the Slack token and its scope checks. Slack was the only integration whose check named a missing scope, so nothing could fill the readiness row's `permissions`.

The `PERMISSIONS` table and the rows' `permissions` field leave `hub/readiness.mjs`, and the degraded word, its sheet and their styles leave the hub page. A ready integration reads green ready. The hub's own **degraded** health word, for a board link that stays broken, is unchanged.

Considered: keeping the helper for a later check that names a missing scope. No check does; one that comes can bring the row's shape back from [an integration missing a permission reads degraded](2026-11-15-0730-an-integration-missing-a-permission-reads-degraded.md).
