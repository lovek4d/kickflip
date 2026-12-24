# Typing / and a letter lists the skills, best match next to the box

[A /name runs a Claude Code skill beside the work](2026-12-22-0015-a-slash-name-runs-a-claude-code-skill-beside-the-work.md) left the owner to type a skill's name whole and from memory. The owner (12/21): "make that a skill invoke surface with an autofill would be super cool". On the demos: "when only / don't show yet. Needs one character", then "Bottom anchored, selected skill is the lowest in the list adjacent to the text box, recommendations in reverse order of relevance above it", then "Drop the period from the no skill matches text. otherwise looks good".

## Decision

- **It opens at the first letter after a leading /**, in a thread's reply box and a board's New task box, and closes when the caret leaves that first word. A bare / shows nothing, and so does a path. The letters before the caret are what counts.
- **The best match is the bottom row, next to the box.** The menu's foot is fixed on the box, so as letters narrow the list it shrinks from the top and the box stays still. Names that start with the letters, or whose part after "plugin:" does, come first, then those that hold them, each A to Z by that part. Every match is in the list, which scrolls and opens at its bottom.
- **Only the selected row shows a description**, whole, under its name. A skill with none shows its name alone. No match reads: No skill matches “xyz”
- **Its keys come before the box's own only while it is open.** Up goes to the next best match and Down back, wrapping round; Enter and Tab pick; Escape closes it and keeps the words; a tap picks and leaves the keyboard up. With Ctrl, Cmd, Alt or Shift held a key keeps what it does in the box, so ⌘↵ and ⌥↵ still send. With no match Enter sends, and the send refuses the name. A pick leaves "/name " with the caret after it, before any words already there.
- **Leaving the box closes it**, since on a phone the request row and the send buttons are hidden while it is open and have to come back.
- **It is a popup** ([every popup opens through one seam](2026-11-18-0300-every-popup-opens-through-one-seam.md)), since New task's sheet clips whatever sticks out of it. `Popup.open` takes `over`, always above the anchor, and `most`, the tallest it gets, and keeps the popup's scroll when it places it again. A finger on a popup in a sheet scrolls the popup and never drags the sheet away. Where the box has too little room above it, the page scrolls the box down.
- **Its rows are the Search field's** (`addHits` and its styles), in one module for both boxes, `board/public/skill-menu.js`.
- **`GET /api/skills` gives `descriptions` by name beside `skills`.** Each is the frontmatter's `description` in the skill's own SKILL.md (`board/skill-files.mjs`): the owner's skills folder, the repo's, an installed plugin's, or the ones synced from claude.ai. They are read at every ask and never kept in `data/skills.json`, which is written only when the names change, so an edited description shows the next time a name is started. A built-in skill has no file, and a file that is missing or can't be read gives no description and never fails the list.

## Consequences

- The Hub page's New task has no menu: its board is picked after it is sent.
- A list that can't be read opens no menu; sending says why.
- A plugin that keeps its skills anywhere but its `skills/` folder shows its names with no descriptions.
