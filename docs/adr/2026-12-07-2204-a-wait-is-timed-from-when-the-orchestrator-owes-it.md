# A wait is timed from when the orchestrator owes it

Amended by [the owner's acts remind in a minute, the rest in ten](2026-12-24-1322-the-owners-acts-remind-in-a-minute-the-rest-in-ten.md): `wait-owed.mjs` `cardWait` decides whose a wait is, by its kind's row.

Amends [a stalled card and an idle board push, and needs-you pushes go](2026-12-05-0250-a-stalled-card-and-an-idle-board-push-and-needs-you-pushes-go.md): a stalled card is timed from when the orchestrator owes its wait, not from the wait's since. Extends [a wait a block held is owed from the block's end](2026-11-17-2028-a-wait-a-block-held-is-owed-from-the-blocks-end.md).

The owner: "Getting a lot of spam of stalled tasks, maybe because they are waiting to test? May need to revisit stalled seam", then "Should be a seam for stalled items in general that enforces this centrally".

The hub's audit over 13 hours (12/07 to 12/08) held 13 stalled pushes, and none was the orchestrator's to speed up:

- 8 were checking waits on verified builds while a lander ran the land suite (10 to 30 minutes with the queue).
- 4 were staging waits of tasks a blocker held. Each pushed less than a second after its blocker landed, timed from when the task staged an hour or more before. The block-ended step writes `unblocked_at` a moment after the blocker closes, and a board check in between saw the task unblocked with no `unblocked_at` yet.
- 1 was a stale wait on a build the usage pause had stopped. It pushed the moment the pause lifted, timed from the build's last line before the pause.

## Decision

- **One seam says since when the orchestrator owes a wait.** `owedFrom` (`board/domain.mjs`) stamps each card wait with `owed`: an ISO time, or null while the wait is in another's hands. `owedSince(w)` reads it. A wait that only the orchestrator ever holds (a New task's intake, an event's wait, another board's question, a log record from before the stamp) has no `owed` and is owed from its since. No timing reads `since` directly: `since` stays the wait's identity (`waitsStep` matches on key, kind and since).
- **What it says.** Words waiting on a reply (the owner's reply, answers, Slack messages, PR comments) are owed from their since, whoever holds the card. Every other wait:
  - is in another's hands while the card's build is paused, by a pause or a held process;
  - is in another's hands when it is a checking wait whose land is the lander's or the board's. That covers every land step but a fault (running, launch, held, resuming, asking), and a fault is a stale wait, owed again;
  - otherwise is owed from the latest of three times: its since, the build's last resume from a pause (the `resumed` hub line), and, for a wait a block holds (`HELD_BY_BLOCK`, and a stale build), the block's end (`blockEndedAt`). The block's end is `unblocked_at`, or the close of the last of the task's blockers, or the recorded end of the last outside dep, so a board check that runs before `unblocked_at` is written still times the wait from the block's end.
- **Every timing goes through it.** These all time a wait from `owedSince` and leave a wait in another's hands out:
  - the stalled push (`stalledStep`, and `server.mjs pushStalled`'s audit inputs, which name `owed` beside `since`);
  - a wait's tone, which stays grey while the wait is in another's hands;
  - the orchestrator's re-wakes (`waitsStep`): a held wait wakes nothing again, and an owed one counts from no earlier than when it became owed;
  - the again line's age;
  - the waits history (`waitsHistory`), whose unpicked time and pickup and clear spans run from when the wait was owed, so the daily long-waits line does too. A wait still in another's hands when it cleared adds no span.

  The logged waits carry `owed` so the history can read it.

## Rejected

- A list of kinds that never stall (checking, staging): a checking wait whose land faults, or a staging wait the orchestrator has owed for an hour, is a real stall.
- Fixing the staging race only in the block-ended step, by writing `unblocked_at` with the blocker's close: the blocker and the task it blocks are written separately, and other ways a block ends (a condition cleared, the owner's Unblock) write it apart too. Reading the blockers' own ends covers a blocker landing, the race seen.
- Moving the wait's `since` to when it became owed: `since` is the wait's identity, so a land handing back or a pause lifting would clear and reopen the wait, waking the orchestrator and logging a wait that never ended.

## Known limits

- A block that ends by a condition cleared or the owner's Unblock has no end time of its own before `unblocked_at` is written, so the same race can still time such a wait from before the block for one check.
- The page's live counters (the waits sheet and a card's "waiting for orchestrator" count) still show how long a wait has been open, from its since.
