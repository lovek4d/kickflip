# Rules for the hub's folders, sidebar and sheets

These rules were written only in the glossary. Each was checked against the code and moved here as [a glossary entry says what the word means, and its rules are in decisions](2026-12-25-1600-a-glossary-entry-says-what-the-word-means.md) says, under the word it is about.

### Sidebar

- A board's context percent is its owner session's last reading, which the status line writes to `~/.claude/kickflip/context/<session>.json`. Tasks and subagents show none.
- A context reading ten minutes old or older is dimmed, and its tooltip says how long ago it was read.
- The Hub row stays selected on the hub page and while one of its settings modals is open.

### Switch mode

- The two presses of s come within a second of each other.
- A board's tile shows its number in place of its icon, for the first nine boards, and any other row's tile shows its letter. The letter each row answers to is orange in its title.
- The Boards label reads "Boards – press a key to switch" over a bar that drains over the 3 seconds switch mode waits for a key.
- No row moves as switch mode starts or ends.

### Shortcuts sheet

- h pressed twice within a second shows the sheet or hides it, wherever the sidebar runs, outside a text field and with no modifier key held. Nothing else opens it.
- It shows only on a device with a fine pointer that hovers, so never on a phone.
- It lists every keyboard shortcut, its keys drawn as keycaps, from the one list `SHORTCUTS` in `board/public/ui-sidebar.js`. A new shortcut is added there.
- It is centred over the dimmed page, and Escape closes it.
