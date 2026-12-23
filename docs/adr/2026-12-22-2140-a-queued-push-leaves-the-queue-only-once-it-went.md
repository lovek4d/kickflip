# A queued push leaves the queue only once it went

Status: accepted, 2026-12-22 (lovek4d/kickflip#1893). Amends [the push queue uses the shared file lock](2026-12-22-2045-the-push-queue-uses-the-shared-file-lock.md): a flush no longer puts anything back.

## Context

A flush emptied the queue, sent, then put back what no device took. A hub stopped in between, or a send step that threw, lost every push the flush had taken.

## Decision

- **A push leaves the queue only once a device took it**, in its own save under the lock. What no device took stays.
- **A hub stopped just after a send may send that push again** at the next flush. That is better than losing it, and its tag replaces it on the device.
- **A push withdrawn or replaced before its turn is skipped.** The flush reads the queue again before each send.
- **A push being sent is marked `sending`** in the queue. Withdrawing it drops it and also closes it on the devices, since it may already be there. The mark stays when no device took it, as a send that timed out may still arrive.

## Considered

- **One save once every push has gone.** A hub stopped partway would send again all that had gone.
- **Closing every withdrawn push.** A queued one that was never sent has nothing to close.
