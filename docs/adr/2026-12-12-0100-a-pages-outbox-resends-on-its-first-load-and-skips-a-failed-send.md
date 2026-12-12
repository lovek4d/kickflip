# A page's outbox resends on its first load and skips a failed send

Amends [Every reply box tap shows its line at once and retries in place](2026-11-14-0530-every-reply-box-tap-shows-its-line-at-once-and-retries-in-place.md).

A New task left in a page's outbox by an earlier visit read sending… for as long as the page stayed open. A page that
opens from its saved copy is already fresh before its first load, so `land`'s first-load test never held and the
resend never ran; a 304 for a current copy never reaches `land` at all. A failed send also stopped the flush, so every
send behind it read sending… with nothing sending it, until Retry, X or a reload.

## Decision

- **The outbox resends once, on the first load that reaches the board**, whether it answers with a board or a 304
  (`app.js` `resendOnce`): the New strip, thread replies, question answers, and clearing the failed flag, as before.
- **A failed send is passed over, not waited on**: the flush (`app-threads.js` `flush`, `view-hub.js` `flush`) sends the
  next send that has not failed, in the order written. The failed one keeps its Retry and X.
