# A task's sends go in the order written, and each line shows when it was written

lovek4d/kickflip#2234. The owner, after sending four messages with the network off: "the messages didn't go through to
the thread in order, they should respect the timestamp of the event itself when putting messages in the thread. Maybe a
counter to avoid missing requests in between". Each failed send retried on its own, so they landed in any order, and the
board dated each line by when it got it.

## Order

- **A send on a task waits for every earlier one on it from that page,** whatever its kind: a message, a tap, an answer
  from the questions sheet (`board/public/app-outbox.js`). So they land in the order written, and none can be missing in
  between. A picture still uploading holds what comes after it on its task. Another task's sends never wait.
- **One refused or taken back lets the rest go.** One being taken back holds only a tap that needs it, as before.
- **What can't wait doesn't:** chips let go as the owner leaves go side by side, since nothing would send them later.
- A send that waits behind a failed one reads retrying, as
  [A send waiting behind a failed one reads retrying](2026-12-30-2325-a-send-behind-a-failed-one-reads-retrying.md) has
  it. A tap the page alone holds, such as a Kill or a script's Run, waits for nothing: stopping something must not wait
  behind a slow picture.

This amends "One send's retry holds no other" of
[A failed send retries by itself, and an X takes it back](2026-12-26-1045-a-failed-send-retries-by-itself-and-an-x-takes-it-back.md).

## Time

- **The page says when each send was written,** in the `x-kickflip-made` header a setting's change already carries
  (`board/page-changes.mjs`). The events and the owner's lines that request writes keep it as `made` (`board/made.mjs`).
- **`ts` stays when the board got it,** so the watcher, unread marks and the orchestrator's waits, which ask what is new,
  never take a late message for one already read.
- **The thread shows and draws by `made`,** on the page and in `item thread`, which also says when one that came over a
  minute late arrived. A message still draws last while it waits, and where it was read once taken up
  ([A message stays in the thread where it was read](2026-12-21-1820-a-message-stays-in-the-thread-where-it-was-read.md)).
- **A clock that is ahead counts as the arrival,** so no line is dated in the future. A clock that is behind is believed.

No entry in `board/shapes/` is due: a copy saved before has no `made`, and its lines read by their arrival as they did.

## Considered

- **A counter on each page's sends,** with the orchestrator told of a missing one. Sending in turn leaves none missing.
- **`ts` as the written time, and the arrival beside it.** Every reader that asks what is new would have had to change,
  and one missed would take a late message for a read one.
