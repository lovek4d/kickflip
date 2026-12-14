# Slack's emoji rows draw from the settings data

Hub › Slack fetched its emoji rows when the modal opened, so it read "Loading the emoji…" until the host answered, and an error when the host was asleep. The owner asked: "can we drop the emoji loading phase? connector can't do that anyway. just rely on standard emojis and typed custom ones".

## Decision

- **The picks come with the settings data.** `settingsView` carries `slackEmoji` (`prEmojiView`), so `/_hub/api/settings` is the one request. There is no `GET /_hub/api/slack-emoji`; a save's POST still answers with the rows.
- **The standard emoji ship with the page** as `board/public/standard-emoji.js`, which `hub/slack.mjs` imports too, so there is one list.
- **The rows draw as the modal opens**, from the settings data the hub page holds or its saved copy. With the host asleep they still show, and only a save fails.
- **A refresh updates the rows in place** (`SlackEmoji`'s `set`): a field being typed in or refused keeps its text, and nothing changes while a save is out.
