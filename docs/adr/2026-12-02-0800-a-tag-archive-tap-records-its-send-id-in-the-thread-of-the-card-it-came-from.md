# A tag archive tap records its send id in the thread of the card it came from

Amends [an archived tag greys out and leaves the picker](2026-11-22-1200-an-archived-tag-greys-out-and-leaves-the-picker.md): the tap still writes data/tags.json and no event, and now also a line in a thread.

The Archive and Restore taps go through the outbox, but nothing the board wrote carried their send id. A slow answer past the page's 15 s limit then read Not sent (`/api/sent` finds the id in an event or in the card's thread), and Retry was refused as already archived, so the entry never cleared.

- `recordOwnerTap` posts the owner's `tag-archived` or `tag-restored` line ("Archived tag X", "Restored tag X") in the thread of the card whose picker sent the tap, carrying the tap's send id, when the tap changed the tag. `recordedSend` finds it there with the tap's key, as it does a Tagged line.
- A tap that changed nothing writes no line; a resend of a recorded tap answers as recorded before it gets that far.

Considered: a send-id ledger in data/tags.json (a list that only grows, read by nothing else); an event (wakes the watcher, which the tap must not).
