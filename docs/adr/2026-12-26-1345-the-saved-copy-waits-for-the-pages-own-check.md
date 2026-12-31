# The saved copy waits for the page's own check

Amended by [The device saves only what changed](2026-12-31-1640-the-device-saves-only-what-changed.md): each save writes a record for each part that changed, not the whole copy. When it saves stays as here.

The saved copy is one record with the whole board and every task's thread, notes and prototypes, about 9.7 MB. It was written a second after each change, up to once a second while agents worked, each save writing about 27 to 31 MB to the phone's storage (measured in a simulated iPhone, on a busy Mac). Sending a change is already only the change; only this save writes everything.

The owner, 2026-12-26, asked how the phone should save while the board changes, picked "Save every 30 seconds, and when you leave the app", with "15 seconds aligned with heartbeat. For now, file a task to save only deltas for performance fun".

- **A change waits for the page's 15 second check** (`B.tick`), so one save takes all that came in since the last, and there is none when nothing did. It has no timer of its own.
- **A board that loads whole is saved after a second**, as is each answer that fills it in, so the phone is soon ready to lose signal.
- **Going to the background, closing or leaving the board saves at once** what is owed. iOS often reports no close, so hiding counts.
- **A tab whose copy is older than the stored one leaves it**, read and written in one transaction. Older is a lower change number in the same shape ([a saved copy is keyed on its shape's number](2026-12-21-0856-a-saved-copy-is-keyed-on-its-shapes-number.md)).

The cost: if the phone closes the app without warning, what is read offline can be up to 15 seconds old. The page catches up from whatever copy it has, so nothing is lost.

Saving only what changed, a record for each thread, note and card, is left to later work: this decides only when the whole copy is written.
