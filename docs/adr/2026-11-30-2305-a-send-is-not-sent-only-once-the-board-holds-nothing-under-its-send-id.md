# A send is not sent only once the board holds nothing under its send id

Amended by [A change sent again runs once and never undoes a newer one](2026-12-26-1400-a-change-sent-again-runs-once-and-never-undoes-a-newer-one.md): the send and its check share one 15 s limit.

This amends the **Not sent is for an answer** bullet of [owner taps wait for the host in the outbox](2026-11-16-1600-owner-taps-wait-for-the-host-in-the-outbox.md): a send with no answer in 15 s reads not sent only once the board says it holds nothing under its send id. The rest stands.

The owner (T-943, 11/30): "Why is not sent stuck on the header when the actual message/implement went through?" Then: "should be broader than just implement btw, this should be a seam perhaps. any sends should verify they were actually not sent."

Under host load the board's answer came after the page's 15 s limit, so the page marked the send failed though the board had written it. Nothing cleared a failed entry once the board turned out to hold it, and it held every later send on its card behind it.

- **One check of what the board holds.** `server.mjs` `recordedSend(sendId, key)` reads the events log for an event of any kind carrying the send id (each answer of a questions sheet's set carries the set's), then key's thread file for a line carrying it (a bare Implement's staged line and a tap's command line do). `GET /api/sent?id=&key=` answers `{recorded}` from it. The hub's `GET /_hub/api/sent?id=` answers the same for a New task queued or routed under the id (`router.mjs` `holdsRequest`).
- **A resend of anything recorded is a quiet success.** The events POST's send id dedupe uses `recordedSend` for every kind, and for an `owner-answers` set the answers' send id. A resent bare Implement, whose staged line writes no event, answers 200 instead of 409 "already staged".
- **A send verifies before it reads not sent.** `ui.js` `sendWithin(send, held)` takes a check (`heldAt(url)`). When the send times out or its connection drops, it asks the check, within 15 s too, before it rejects: a send the board holds resolves as sent; one it doesn't, or a check that fails, rejects as before. The reply box's outbox (`app-threads.js`), the questions sheet (`app-questions-sheet.js`) and the hub's New task box (`view-hub.js`) pass it. A refusal the board answered is its word, and asks nothing.
- **A failed entry clears once the board shows it.** The check can run before a loaded board writes the send, and a page may be closed when it would have run. So a failed outbox entry whose send id a loaded or patched thread holds leaves the outbox (`app-threads.js` `heldSends`), its card's not sent with it, and the card's later sends go. A failed answer set clears the same way (`app-questions-sheet.js` `held`), a failed New task once the board lists its ask under the send id (`heldAsks`), and a hub New task once the hub lists it as routed.

What a slow tap records, and when: [A slow tap is recorded under its sendId before its work starts](2026-12-22-1232-a-slow-tap-is-recorded-before-its-work-starts.md).

Considered:
- a longer send limit: a slow board still loses the race at any limit, and a phone that slept mid-request would read sending… longer;
- the check alone, with no reconcile: the board can write the send after the check answered, which is when the owner saw it stuck;
- a script offer's Run and Decline: they don't go through the outbox and never read not sent, so they are unchanged.
