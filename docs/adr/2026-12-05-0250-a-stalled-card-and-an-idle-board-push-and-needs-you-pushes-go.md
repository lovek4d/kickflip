# A stalled card and an idle board push, and needs-you pushes go

Amended by [the minutes before the idle and stalled pushes are one Hub setting](2026-12-05-1603-the-minutes-before-the-idle-and-stalled-pushes-are-one-hub-setting.md): the 15 minutes are Hub settings' Push after N minutes.

The owner asked to be told when an orchestrator wait runs past 15 minutes, and to cut the waits that needn't be long. An audit of the waits history from 11/22 found most long waits came from held builds: five cards blocked for host load made 135 of 172 re-wakes, because a block held a card's staging, limbo and unblocked waits but not its calls or checking ones. Pickup is near instant (0 minutes median), so a push timed on unpicked would almost never fire; timed on the wait's since it fires about 15 times a day.

On the needs-you row, the owner: "It goes stale too fast, can't have live numbers in a notification unless we can keep them up to date." On what pushes instead: "Nothing: the page and the badge only", with "15 minute can have 2 messages: “board idle for 15 minutes” (single notification id, one per board), or “#234 stalled for 15 minutes” (notification id per task, multiple allowed at once). Idle should cover action needed, without being noisy while a board is still productive."

## Decision

- **A block holds calls and checking too.** `HELD_BY_BLOCK` (`board/domain.mjs`) is staging, limbo, unblocked, calls and checking. A blocked card's held waits drop from the list, so they never re-wake the orchestrator, never read red and never count in long-waits; once the block ends they are owed from `unblocked_at`.
- **A pickup is never before its wait.** A card's working mark or write counts as a wait's pickup only at or after the wait's since, so an earlier wait's pickup no longer marks a later one picked.
- **A stalled card pushes.** A card whose orchestrator wait (any kind but limbo) has been open 15 minutes from its since pushes "<ref> stalled for 15 minutes", the ref as the wait line names it, with the card's title, opening the card, tagged `stalled-<key>` so several cards show at once (`domain.mjs stalledStep`, `server.mjs pushStalled`, `data/stalled-pushes.json`). It sounds once per stretch, from the card's oldest such wait; a second wait on the same card adds nothing. It closes, or its queued copy drops, once none of the card's waits is 15 minutes old. It waits out quiet hours (`--now`). While the hub's not-listening push covers the board (`hub/boards.mjs deafPushed`), a card turning stalled is recorded unpushed, so it doesn't push twice with the deaf push. The first check after a start records what is stalled without pushing. Waits no card holds (a triage, an event, another board's question) don't push.
- **The idle push reads "<board> idle for 15 minutes"**, tagged `idle-<route>`, one per board. It is what covers action needed: a board waiting on the owner with nothing building or working reads idle, so a productive board stays quiet. Its rule is unchanged ([an idle board pushes once when it has gone idle](2026-11-04-0257-an-idle-board-pushes-once-when-it-has-gone-idle.md)), and it still needs the board's Idle notification on.
- **Nothing pushes when a card needs the owner.** The board's live row (`ownerRow`, `board-<route>`, `data/action-pushes.json`) goes; the page and the app badge show what waits. A board's leftover row is closed once and its file removed. A task's reminder and bell still push.
- **Queued pushes go as themselves.** A flush sends each queued push, the newest of each tag, with no "N need you on <board>" summary (`hub/schedule.mjs notifications`). The badge still counts what waits.

Supersedes [a board's needs-you pushes are one live row](2026-11-15-1300-a-boards-needs-you-pushes-are-one-live-row.md), [queued pushes go as one summary per board](2026-11-02-1733-queued-pushes-go-as-one-summary-per-board.md), alerts opt in to sounding the live row (the switches no longer sound anything, and [are since removed](2026-12-05-1732-the-alerts-switches-and-silent-pushes-are-gone.md)), the "a wait never pushes the owner" line of [Tap Done and orchestrator-wait reminders do not push](2026-11-15-1500-tap-done-and-orchestrator-wait-reminders-do-not-push.md), and the owner-facing reading of [orchestrator waits keep a history](2026-11-16-1400-orchestrator-waits-keep-a-history-and-waits-history-audits-it.md), whose long-waits event stays the orchestrator's. Amends [an idle board pushes once when it has gone idle](2026-11-04-0257-an-idle-board-pushes-once-when-it-has-gone-idle.md) for its words and tag.

## Rejected

- Timing the push on unpicked: pickup is near instant, so it would almost never fire.
- One stalled push per board, the newest replacing the last: the owner wants one per task, several at once.
- A live count in any push: it goes stale on the phone.
- Pushing a stalled card once the deaf push's outage ends: the session that comes back picks its waits up; the deaf push already told the owner.
