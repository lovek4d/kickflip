# A refused integration token reads red

A Linear key or Slack token the service refused is broken, not waiting: by the colour priority (red > orange) its row reads red, tile and "not ready" word. The readiness row carries `refused: true`; a missing key stays orange. T-405 kept it orange; this supersedes that call.

Amended by [Slack goes through Claude's Slack connector, once a minute](2026-12-04-0800-slack-goes-through-claudes-slack-connector-once-a-minute.md): Slack has no token; its row reads red while the connector's last call failed.
