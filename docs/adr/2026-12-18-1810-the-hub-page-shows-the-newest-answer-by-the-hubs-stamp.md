# The hub page shows the newest answer by the hub's stamp

lovek4d/kickflip#1737. A setting changed on the hub page could read its old value on return. The page drew a save's answer but kept only a load's in this device's copy, so the next visit painted the copy from before the save. A load asked before the tap and landing after it drew the old value over the new one too. A second device saw a change only on its own 30 s timer, which the owner questioned: "Why 30s? Why can't the hub and all boards ride one sync tick?"

Amended by [A save never waits for its copy's write](2026-12-22-1052-a-save-never-waits-for-its-copys-write.md): the control rests once the answer is drawn.

Amended by [A page draws none numbered lower than what it shows](2026-12-31-0717-a-page-draws-none-numbered-lower-than-what-it-shows.md): the hub saves its stamp, and the sidebar and the boards are ordered by a number too.

## Decision

**The hub stamps each answer.** `/_hub/api/hub`, `/_hub/api/settings` and every save that answers with their data carry `stamp`, one rising number the hub takes before it reads any state (`hub/views.mjs` `nextStamp`). A save takes its stamp after its write, so its answer is newer than any read that missed the write. The number is the clock's milliseconds, or one more than the last stamp when that is higher, so it keeps rising across a hub restart.

**The newest stamp wins.** The page draws an answer, and the device's copy keeps it, unless a higher stamp is already there. The order answers land in doesn't matter, and another device's later change wins over an earlier save on both. `pageCopy.saveAnswer` compares and writes in one transaction, and the refill after an update goes through it.

**One path saves a hub setting** (`board/public/hub-kit.js` `answers`): the forms on the hub page and in Hub settings, the Pull in issues ask and the auto update box. The control is disabled with its spinner until the save's own answer is drawn and in the copy. A newer answer landing meanwhile waits and is drawn as the spinner ends. A failed save draws the old value back and toasts the hub's reason, or "Could not save. Is the host awake?". Keep awake and auto update now answer with the hub page's data, since only that page has them.

**The hub's stream says when to read.** `/_hub/stream` sends `hub`, an event with no data, after each write that changes those answers and on the hub's 15 s clock. The shown hub page and Hub settings read again on it, and every other page ignores it. They have no timer of their own: they read on open, on the event, when a dropped stream reopens and when the page shows again, and the page timer's check reads only while the stream is down. An event during a save, a load, an unsaved edit or an open dialog is kept and read once that ends.

## Considered

- **Dropping loads that were out at the tap.** It can't order two devices' changes, or tell a saved copy from a late answer.
- **Sending the data in the event.** The hub would build it on each tick whether or not any hub page shows.

## Consequences

- Saves that answer with only their own part, such as the rules, reviewers and Slack emoji, put that part into the answer shown and keep its stamp. The event that follows the save brings the full answer.
- While a Hub settings dialog is open its values change only by its own saves. Another device's change shows when it closes.

Supersedes in part [the browser's polls ride the change stream](2026-11-15-1921-the-browsers-polls-ride-the-change-stream.md), which kept the hub page's 30 s poll.
