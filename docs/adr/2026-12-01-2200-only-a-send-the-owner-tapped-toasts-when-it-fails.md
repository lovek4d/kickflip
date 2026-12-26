# Only a send the owner tapped toasts when it fails

Superseded in part by [a failed send retries by itself, and an X takes it back](2026-12-26-1045-a-failed-send-retries-by-itself-and-an-x-takes-it-back.md): no send from an outbox toasts that it failed. One the board refuses toasts why, unless its line is on screen, and one with no answer retries.

"That didn’t go through. Is the host awake?" answers a tap. A send the board never recorded toasts it only if the owner tapped it, or tapped its Retry, on this page (`app-threads.js` `ownerTapped`).

- **A resend nobody tapped is quiet.** The outbox goes out again after a page load (`resendOutbox`) and when the link comes back (`linkChanged`). If one fails, its row reads Not sent and the header says so, with no toast: opening a thread from a link used to show the toast for a send from an earlier visit. A tap the board refuses as moved (409) still leaves the outbox with its reason as a toast, since nothing else says why it is gone.
- **A 5xx that isn't JSON is out of reach.** The hub's own 502 page while a board restarts reaches `claude.js` `send` as an error with `unreachable`, like a connection that dropped: the link goes down, the header reads Board offline, and the send stays queued instead of toasting.
- **Show more's fetch of older tasks is a read.** Its failure reads "Couldn’t load. Tap to retry" on the row itself, with no toast.

The other "Is the host awake?" toasts (the pause form, the banner and prompts) are each a tap's own send and stay. Supersedes the toast rule in [a tap waits for the server to record it](2026-11-03-1850-a-tap-waits-for-the-server-to-record-it.md) and [every owner tap the server can apply draws at once](2026-11-03-0500-every-owner-tap-the-server-can-apply-draws-at-once.md).
