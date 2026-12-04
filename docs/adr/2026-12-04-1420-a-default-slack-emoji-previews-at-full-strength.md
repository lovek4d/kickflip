# A default Slack emoji previews at full strength

Amends [Slack emoji are typed into plain text fields](2026-12-04-1300-slack-emoji-are-typed-into-plain-text-fields.md), which faded the preview of a row left at its default. The owner asked: "slack emoji selector, default emojis should not be grayed out".

## Decision

- **A default row's preview looks like a changed row's** (`board/public/slack-emoji.js`). The empty field's placeholder is the one visible sign that a row is at its default.
- **The preview's label still says it**: `Default, :<name>:`, for a screen reader.
