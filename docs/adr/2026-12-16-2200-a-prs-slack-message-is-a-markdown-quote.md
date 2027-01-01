# A PR's Slack message is a Markdown quote, and every Slack post is Markdown

Since the hub posts through Claude's Slack connector
([Slack goes through Claude's Slack connector once a minute](2026-12-04-0800-slack-goes-through-claudes-slack-connector-once-a-minute.md)),
a PR's message lost the coloured sidebar a token post drew, its bold title showed in italics, and the sign-off showed
as a bullet. A spike on the connector's own session (12/14) found why:

- `slack_send_message` takes text only: `channel_id`, `message`, `thread_ts`, `reply_broadcast`, `unfurl_app_links`,
  `draft_id`. No attachments, colour or Block Kit blocks, so no coloured sidebar.
- It reads standard Markdown and Slack stores the result as mrkdwn: `[PROD-1](url)` became `<url|PROD-1>`, `**…**`
  became `*…*` (bold), `_x_` stayed italic, and a line starting "- " became a • bullet. So the mrkdwn we wrote was read
  as Markdown: `*title*` is Markdown italics.
- Lines each starting "> " are stored as one quote, which Slack draws with its grey bar.

## Decision

- **A PR's message is one Markdown quote** (`board/slack-store.mjs` `prLink`), so Slack draws its grey bar:
  ```
  > [PROD-1](ticket url)
  > **[title](pr url)**
  > _+207/-119 · 4 files · low risk_
  ```
  The ticket line only with a ticket; "(N days old)" from two days old inside the italics of the last line; no emoji
  ends it. A link is always drawn in Slack's link colour, so the ticket id stays blue. It stays unsigned
  ([Only a Slack post with a model's words is signed](2026-12-14-1632-only-a-slack-post-with-a-models-words-is-signed.md)).
- **Every post is Markdown** (`hub/slack.mjs` `slackMarkdown`, which replaces `slackMrkdwn`): bold, italics, strikes,
  links and bullets stay as written; a heading becomes a bold line and an image a link, which Slack has no form for;
  a mrkdwn link `<url|words>` becomes `[words](url)`, and a mention such as `<@U1>` stays.
- **The connector's prompt says the text is Markdown**, and a re-handed send (`since`) matches a posted message by
  its text as Slack stores it, the Markdown turned to mrkdwn.

## Considered

- **A quote with the signature emoji ending its last line.** The owner dropped it: no emoji on the PR message.
- **No bar.** The connector adds its own quoted "Sent using @Claude" footer, so the quote reads nested on read-back;
  the owner kept the quote.
