# Tags and Related to share one search-and-add chip

The owner asked that adding a tag mimic adding a link, which opened a search field in its own row while a tag opened a
separate popup, with one shared component for both ("SearchAddChip").

- **`ui-cards.js searchAddChip` draws both rows**: chips with a ×, the add chip, the field it turns into and the hits
  under the row. It holds no tag or link words: `tagRow` and `relatedRow` give it the row's name, chips and labels,
  `tagHits` and `linkHits` its hits and note. `app-cards.js ADD_ROWS` holds each row's hits, pick and ×, over one open
  search, so opening one closes the other. A third row is one more entry.
- **+ Add tag** lists the board's unarchived tags holding the words typed, most used first but one named exactly as typed
  ahead of them, so Enter picks it, without the card's own, each with its count as a number only (owner: "Drop “cards” from desktop copy in dropdown rows, always a number only"), then
  New tag for a name no tag has. A tap, or Enter for the first, puts it on and closes the field, as a link's pick does.
- **The popup and the card menu's Tag… are gone** (owner: "we can drop tag from the context menu, single entry on the
  existing row"). A card whose menu would be empty (Done, with no links, bell or bump) draws no "…", as before tags.
- **Archive, or Restore, sits on the tag banner** (the owner's pick), which a tap on a card's tag chip opens, or on a
  name in the open card's Tags row, so a tag behind +N can be archived (the orchestrator's call). The banner keeps the
  key of that card, so the tap's line and send id still land in that card's thread and a slow tap reads sent
  ([a tag archive tap records its send id](2026-12-02-0800-a-tag-archive-tap-records-its-send-id-in-the-thread-of-the-card-it-came-from.md)).
- **An archived tag is not offered.** Its whole name typed makes no New tag: the row reads Archived and opens that tag's
  banner with the open card's key, so a tag no card carries can still be restored.

Supersedes the picker parts of [an archived tag greys out and leaves the picker](2026-11-22-1200-an-archived-tag-greys-out-and-leaves-the-picker.md)
and [a card carries board-only tags](2026-11-22-0200-a-card-carries-board-only-tags.md).
