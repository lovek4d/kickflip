# No push fires on time passing alone

The owner asked: "drop idle notifications entirely". The idle push went with
[no board pushes when it goes idle](2026-12-17-0500-no-board-pushes-when-it-goes-idle.md); the stalled push was the last
push that fired only because minutes passed.

## Decision

- **No board pushes "<ref> stalled for N minutes".** `board/stalled-pushes.mjs`, `board/domain.mjs` stalledStep and
  the `data/stalled-pushes.json` state are gone, and `deafPushed` in `hub/boards.mjs` with them: the not-listening push
  no longer has a stalled push to cover.
- **Hub settings has no Push after N minutes.** Its stepper, its route `/_hub/settings/push-minutes`, its reader and
  writer (`shared/hub-settings.mjs`) and `pushAfter` in `/_hub/api/settings` go.
- **A hub migration drops the stored value** (`board/migrations.mjs` drop-push-minutes): `pushMinutes` leaves
  settings.json. A board's old `data/stalled-pushes.json` is left to sit unread.
- **A stalled wait is still seen on the board.** Its colour (grey, orange after 15 minutes, red after 30), the
  orchestrator's re-wake every 15 minutes and the watcher's "still waiting" lines are unchanged; only the owner's push
  goes.
- **What still pushes**: faults, prompts, asked-for reminders and bells.

Supersedes [a stalled card and an idle board push, and needs-you pushes go](2026-12-05-0250-a-stalled-card-and-an-idle-board-push-and-needs-you-pushes-go.md),
[every wait on the orchestrator pushes the owner once stalled](2026-12-12-2318-every-wait-on-the-orchestrator-pushes-the-owner-once-stalled.md)
and [the minutes before the idle and stalled pushes are one Hub setting](2026-12-05-1603-the-minutes-before-the-idle-and-stalled-pushes-are-one-hub-setting.md).
