# Expanding a card opens its notes and nothing else

While the pane shows (900px and up), expanding a card opens its notes in the reader sheet, whatever else the card holds
(owner, T-1174: "always open notes modal on expanding a card, nothing else"). The questions sheet never opens by itself.

- A card with open questions opens its notes, not its questions sheet. `followCard`, `leaveCard` and the sheet's
  `autoOpen` flag are gone from `app-questions-sheet.js`; the expand handler in `app-cards.js` calls only
  `followCardNotes(key)`, and collapse only `leaveCardNotes(key)`.
- A card with no notes yet opens the notes sheet with the card's title and "Nothing in its notes yet"; the sync's notes
  repaint it once they exist.
- A sheet the owner opened stays; only notes that followed a card swap to the next card's. A phone, with no pane, opens
  nothing on expand, as before.
- Questions are reached by their own links: the card's button, now **Open Items**, the pane landing's chips, and a
  thread's questions line, and a questions URL (`focusQuestion`). A question the board download left out as resolved
  still names its topic (`topicOf`), so a thread's questions line opens the resolved sheet, as the button does.

This amends [a card with no questions opens its notes by itself](2026-11-18-1200-on-desktop-a-card-with-no-questions-opens-its-notes-by-itself.md),
[a card's questions sheet opens once, hides on collapse and a tap keeps it](2026-11-16-2330-a-cards-questions-sheet-opens-once-hides-on-collapse-and-a-tap-keeps-it.md),
the closing divergence line of [on a phone a card's questions open over the card](2026-11-16-0828-on-a-phone-a-cards-questions-open-over-the-card.md)
(the questions sheet no longer opens on desktop either), and the mention of `followCard` in
[a sheet stacks only from a tap inside another](2026-11-24-0300-a-sheet-stacks-only-from-a-tap-inside-another.md).
