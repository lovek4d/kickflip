# An open card's new messages follow the read mark

Status: accepted (owner, 12/18). Narrows [Read marks live on the board](2026-11-05-0910-read-marks-live-on-the-board.md).

- A card's "N new messages" counts the messages past its read mark, open or closed. Opening a card no longer hides it.
- The count drops only as `watchUnread` moves the mark (a line shown fully on screen, page visible, owner not away), and goes, with its separator, at none. Each move redraws the board.
- Its open questions' asks still count as one message until their line has shown ([A thing is new until its line has been on screen](2026-12-25-0610-a-thing-is-new-until-its-line-has-been-on-screen.md)).
