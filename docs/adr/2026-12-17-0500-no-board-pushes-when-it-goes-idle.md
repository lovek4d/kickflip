# No board pushes when it goes idle

The owner asked: "Drop the idle notification pls, simplify away accordingly."

## Decision

- **No board pushes "<board> idle for N minutes".** The idle check (`board/server.mjs` checkIdle, `board/domain.mjs`
  strictlyIdle, idleStep and idleSummary), its `data/idle.json` and the "closed since the last idle push" body are gone.
- **Hub settings has no Idle notification.** Its row, its route `/_hub/settings/idle-notification`, its reader and writer
  (`shared/hub-settings.mjs`) and its key in `/_hub/api/settings` go.
- **A hub migration drops the stored value** (`board/migrations.mjs` drop-idle-notification): `idleNotification` leaves
  settings.json, so no stored setting outlives the code that read it. A board's old `data/idle.json` is left to sit
  unread.
- **Push after N minutes stays**, for the stalled-card push alone; its words no longer name idle.
- **An idle board still does everything else it did idle**: pulling ready cards, the daily todo triage, restarting once
  its cache lapses, stopping an idle session. Only the push goes.

Supersedes [an idle board pushes once when it has gone idle](2026-11-04-0257-an-idle-board-pushes-once-when-it-has-gone-idle.md)
and [the idle push is one Hub setting, on by default](2026-12-05-1700-the-idle-push-is-one-hub-setting-on-by-default.md).
Amends [the minutes before the idle and stalled pushes are one Hub setting](2026-12-05-1603-the-minutes-before-the-idle-and-stalled-pushes-are-one-hub-setting.md):
the minutes time the stalled push alone.
