# A draft's save and thumbnails survive a reload

New task's text and thumbnails didn't always come back after a reload (#1426). Drafts still live on the server
([composer drafts live on the server](2026-11-18-1200-composer-drafts-live-on-the-server.md)); these change how the page
reads and writes them.

- **A restored image is drawn from its upload.** The thumbnail came from the blob URL made as the file was picked,
  which dies with the page, though the upload still sent. `BoardAttach.restore` now points a done image at
  `<site>/uploads/<file>`. The hub serves its own uploads at `/_hub/uploads/<file>` for it, answering as a board does.
- **A focused box not yet typed in takes its first draft.** Opening New task before the board first answered marked the
  draft as seen and skipped the focused box, so it stayed empty and typing saved over the draft. This narrows "never a
  box with focus": one the owner typed in or emptied still keeps what it holds.
- **As the page hides, what the server hasn't answered for is sent at once, keepalive.** A box's saves go one at a time,
  so a reload during one dropped the newer words queued behind it, and cut off a save in flight sent without
  keepalive. A queued save that a newer one has replaced is then never sent, so it can't land after it.

A file still uploading at a reload is dropped, as before (owner, #1426).
