# A picked file is kept on the device until the board has it

Status: accepted (lovek4d/kickflip#2232). Amends:

- [A new task's media shows as thumbnails and sends atomically](2026-11-15-0040-a-new-tasks-media-shows-as-thumbnails-and-sends-atomically.md) and
  [A thread reply's and an answer's attachments send atomically, with thumbnails](2026-11-16-1030-a-thread-replys-and-an-answers-attachments-send-atomically-with-thumbnails.md):
  a file still uploading at a reload is no longer lost with the page.
- [A draft's save and thumbnails survive a reload](2026-12-05-1030-a-drafts-save-and-thumbnails-survive-a-reload.md): nor is one still uploading in a text box.
- [A change sent again runs once and never undoes a newer one](2026-12-26-1400-a-change-sent-again-runs-once-and-never-undoes-a-newer-one.md): an upload names itself too.

A message already waited for its pictures, and each try uploaded again what had failed. But the picture read "Upload
failed" while its message read "retrying…", so it looked dropped. And one really was dropped by a reload, or by iOS
closing the app: a picked file lived in the page alone.

## Decision

- **A sent file reads as its message does**: its bar while it goes up, and from its first failed try "retrying…", red and
  pulsing, until it is up. Only a file that can never go says why: over 20 MB, refused by the board, or lost.
- **Each picked file is kept in the browser's own database from the pick**, under its site and an id made for it, with the
  box it is in (`kickflip-files`, `board/public/attach.js`). A New task, a reply and an answer all pick through that file.
- **It goes once nothing needs it.** In a text box that is as the board has it. In a send's box it is as the send takes
  its files, since the upload may end while no view is there to write its address in the outbox. Its X takes it off at
  once, and so does a refusal. A send taken back puts its files back in the text box, still kept until they are up.
- **A send's files come back with the send**, from the ids in its outbox entry, as the view mounts. So its line draws them
  with the board out of reach too.
- **A text box's files draw at once after a reload and go up once the board has landed.** An upload that ends saves the
  draft's list of files, so the page must have the server's list first, or the draft would lose the others. A draft
  that comes in now replaces the uploaded files alone and leaves one still on its way.
- **A device with no room keeps the file in the page**, as before, and a reload then says "Lost in a reload".
- **A read that fails is a failed try**, which goes again. Only a file that is known to be gone is lost.
- **A tab has its files' locks** (Web Locks). Another tab shows a text box's file only once the first has closed, so the
  same picture is never in both, and one sent from the first never comes back in the second.
- **An upload names its id** in `x-kickflip-upload`. The board keeps which file it stored for each, beside the uploads'
  own records, and answers a repeat with that file, storing nothing. Of two side by side the first to end is kept, and
  neither waits for the other, as one cut off may take minutes to end.

## Considered

- **A store in the saved copies' database.** A new store there means a new version of it, and a page still open from
  before the update could then no longer read its copies.
- **`x-kickflip-send` for the id.** A repeat under it answers only that it was sent, and an upload needs its file's address.
- **Keeping the bytes in place of the file.** Reading them takes time in which the app can be closed, and a store of
  files holds none of them in memory.
