# The minutes before the idle and stalled pushes are one Hub setting

Amended by [no board pushes when it goes idle](2026-12-17-0500-no-board-pushes-when-it-goes-idle.md): the minutes time the stalled push alone.

The idle push and the stalled push each waited a fixed 15 minutes. The owner asked: "Maybe even add a setting for the
time to wait, later separate ticket", and, asked whether one setting or one each, picked "One setting for both".

## Decision

- **One number, Hub settings › Notifications › Push after N minutes**, beside Idle notification, times both: a board's
  idle push and a card's stalled push. Each push's words name it: "<board> idle for N minutes", "<ref> stalled for N
  minutes".
- **15 until set, 5 to 240 in steps of 5**, as Test time limit is drawn and bounded: settings.json `pushMinutes`
  (`shared/hub-settings.mjs` readPushMinutes, setPushMinutes), its stepper posting to `/_hub/settings/push-minutes`.
- **Each board server reads it as it checks** (`board/server.mjs` checkIdle, pushStalled), so a change takes at the
  board's next check, at most a minute on. A stretch or wait already open is measured against the new number: raising it
  closes a stalled push whose wait is no longer that old, which pushes again once it is; an idle stretch that already
  pushed stays pushed.
- **Idle notification off leaves the number in force** for stalled pushes, so the stepper is always usable.
- The hub's not-listening push, the re-wake intervals and long-waits keep their own 15 minutes: they aren't these
  pushes.

Amends [a stalled card and an idle board push, and needs-you pushes go](2026-12-05-0250-a-stalled-card-and-an-idle-board-push-and-needs-you-pushes-go.md)
and [an idle board pushes once when it has gone idle](2026-11-04-0257-an-idle-board-pushes-once-when-it-has-gone-idle.md),
for the fixed 15 minutes.

## Rejected

- One number each for idle and stalled: the owner picked one for both.
