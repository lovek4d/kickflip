# Slack emoji are typed into plain text fields

Since [Slack goes through Claude's Slack connector, once a minute](2026-12-04-0800-slack-goes-through-claudes-slack-connector-once-a-minute.md), Hub › Slack's picker offered the standard emoji only, so a workspace emoji could no longer be chosen. The owner asked: "Slack emoji picker should just be plain text fields, with a preview that shows the emoji if available else ?" Picking the take with the field on the row's right: "Flip the icon to the right side, and have the default be a placeholder style when-empty, so clearing the box resets it to default. No extra line. Also drop the redundant icon on each row".

## Decision

- **A row is its title, a text field and a preview** (`board/public/slack-emoji.js`). There is no row icon, second line, "standard" tag, Use default or popup grid. In a narrow modal the title sits above the field.
- **Empty is the default.** The default's name is the field's placeholder, and its emoji previews [at full strength](2026-12-04-1420-a-default-slack-emoji-previews-at-full-strength.md). Clearing the field resets the row, and typing the default's own name does the same. `prEmojiView` gives each row `standard` and `name`, empty at the default.
- **Any name can be typed.** The preview comes from `hub/slack.mjs` `STANDARD_EMOJI`; every other name previews as ?, a workspace emoji and a real standard emoji the list lacks alike. It still saves.
- **A field saves when it is left or on Enter**; Escape puts the saved name back, and on a changed field leaves the modal open. Colons are dropped from what is typed, and shown around a saved name.
- **The server alone says what a name is** (`setPREmoji`, `setSignOff`). A refused name, such as one with spaces or capitals, stays in its field, marked red, with the server's reason above the rows.

## Considered

- The other takes of prototype `t1053-emoji-fields`: the preview in the row icon's place with saving as you type, columns with an explicit Save, and the popup grid kept.
