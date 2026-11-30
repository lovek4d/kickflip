# A card's waiting messages make one wait, read whole

Several owner messages waiting on one card were already one reply wait (`ownerWordOf` in `board/domain.mjs`), but the wait took its pickup from the oldest message. Reading only that one marked the whole wait picked up, so a second, unread message left the unread list (`/api/working`) that the Stop hook and the 1-minute re-wake read, and waited for the hourly re-wake of a picked wait.

**Picked as a whole.** The wait reads picked up only once every waiting message on the card has been handed over, and then at the latest handover. `inbox read <card>` already hands over every unread message of the card together, so one pass answers them all.

**Nothing is refused.** A write on a card with an unread message goes through. An inline reply answers only its own message, leaving the later ones waiting; a plain thread line answers every message handed over before it.

**The re-wake is 1 minute.** The owner asked for 1 minute over 2 on 11/30 ([an unread request re-wakes the orchestrator in 1 minute](2026-11-18-1400-an-unread-request-re-wakes-the-orchestrator-in-1-minute-and-stop-names-it.md)).

**Not done.** A write refused on unread words was planned first and dropped: the owner wanted no response prevented.
