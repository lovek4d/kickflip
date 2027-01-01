# What you change goes straight into the device's copy

lovek4d/kickflip#2291. Replaces [A draft is kept on the device until its server answers](2026-12-31-1134-a-draft-is-kept-on-the-device-until-its-server-answers.md).
Amends [The device saves only what changed](2026-12-31-1640-the-device-saves-only-what-changed.md) (the copy has no
drafts, and a store beside it holds what the owner changed), [Every choice is kept before it's confirmed](2026-12-26-0712-every-choice-is-kept-before-its-confirmed.md)
(the tab keeps no picks or notes), [A change sent again runs once and never undoes a newer one](2026-12-26-1400-a-change-sent-again-runs-once-and-never-undoes-a-newer-one.md)
(where a change waits) and [Owner actions follow state, gone pushes close, stale taps are refused](2026-11-15-0800-owner-actions-follow-state-gone-pushes-close-stale-taps-refused.md)
(a repeated Start or Merge). Extends [The board never waits for its saved copy](2026-12-22-0647-the-board-never-waits-for-its-saved-copy.md)
to that store.

What the owner changed waited in the browser's fast storage: drafts, settings, messages and taps, each under keys of its
own, with the board's copy in a database beside them. An answered draft left the one before it was in the other, so a
reload in between showed older words, and typing over them made them the newest. The owner, 2026-12-31: "Why isn't it
just written directly to the device copy?", and then: "Broad, this should apply to all fields and toggles etc. there
should not be an intermediary layer between changes and device copy."

## One place

- **Each change is a record in the database the board's copy is in,** in a store of its own, `mine`, written as the change
  is made (`board/public/device-store.js`). Screens draw the copy and these records together.
- **It is a store of its own, not a field in the copy's records.** A save of the copy replaces records with the server's,
  and a copy of another shape is dropped, which nothing unsent may be.
- **A draft is one record,** the server's words and this device's own, by field, with a mark on each field the server
  hasn't answered for (`board/public/draft-record.js`). An answer clears the mark and keeps the words, so there are no
  two places to agree. The board's copy leaves its drafts out. An answer's times are taken with its words, since the
  server counts a time ahead of its clock as its own now.
- **A message, tap, answer or read mark leaves the screen's list at its answer, and the device with the copy that shows
  it,** in one transaction. A page that ends in between sends it again, and the board answers that it has it.
- **An edit runs again on what is stored,** in its own transaction, so two tabs' edits to one record join. A tab tells
  the others which records moved.
- **What is unsent is never thrown away with a copy.** It follows a board that is renamed to its new address. What waits
  for a board that is closed stays, and goes once it is opened again.
- **A secret is never there,** nor is a button that starts something on the host, which a reload drops as before.

## When the database doesn't answer

- **Nothing drawn waits for it.** What it holds comes onto the page as it opens, as a late answer does.
- **After 2 seconds the records go to the fast storage,** under the keys they had before it, which each opening of the
  database moves in and clears. The same move brings in what an older version of the page left.
- **A connection the browser ends is opened again,** and what was changed meanwhile is written then.
- **A change that can't be saved,** as on a full device, stays in its page and is still sent.

## Three kinds of change

The owner named them: "Newest wins, first wins, additive", and then of the last, "Append actually". Each thing the owner
can change is of one kind, said where it is defined, a tap's in `TAPS` (`board/public/ui-requests.js`).

- **Newest wins:** typed words, form fields, picks, the design shown, settings, entries of a list, read marks, and a tap
  that sets a state either way, such as Done and Reopen. An older one arriving late changes nothing. A draft is ordered
  on the device and the server, and the rest by the server alone.
- **First wins:** Start, Merge, Cancel of a New task, a script's Run or Decline, closing, reopening or deleting a board,
  and placing or dismissing a routed message. A later one of the same changes nothing and is answered as done, with no
  red line (`board/first-wins.mjs`).
- **Append:** messages, requests, new tasks, answers and files. Each is taken once by its send id, and two are never one,
  whatever their words.

**First wins holds for one round of the task's state, not for good.** A Start after the task went back to Todo counts,
and so does a Merge after a failed one. One refused for another reason, such as a block or a conflict, is still refused,
and so is a Start of a task that is done.

Buttons that act on the host alone, such as Kill, Rebuild and sending a recommended reply, are of no kind. Each runs once
by its send id, and a second one is a new act.

## Measured

One draft's record, on a board of 1,355 records, in Chrome and in Safari on a simulated iPhone, 2026-12-31.

| | Fast storage | Database, held open |
|---|---|---|
| Until written, mean | 0.01 to 0.03 ms | 0.10 to 0.21 ms |
| Kept when the page's process is killed 0 to 500 ms after a key | 60 of 60 | 180 of 180 |
| Kept when all of the browser is killed 0 to 500 ms after a key, iPhone | 1 of 30 | 90 of 90 |
| The same, Chrome | 0 of 30 | 90 of 90 |

Which of the two closings a real iPhone's swipe is wasn't tested.

## Considered

- **Keeping an answered draft until the copy has it.** It ends the older words on a reload, and keeps two places that
  have to agree.
- **Writing a change into the card itself.** A refusal would need the card as it was kept too, and each answer from the
  board would have to be changed again.
- **Newest wins on the device for settings and taps too.** The server would send a time with every value, for an order it
  already keeps.
