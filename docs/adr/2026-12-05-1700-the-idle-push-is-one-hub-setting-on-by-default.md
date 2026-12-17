# The idle push is one Hub setting, on by default

Superseded by [no board pushes when it goes idle](2026-12-17-0500-no-board-pushes-when-it-goes-idle.md): the idle push and its setting are gone.

Idle notification was a board setting, a Board default with a per-board override, off until set. Once needs-you pushes
went, the idle push became what covers a board waiting on the owner
([a stalled card and an idle board push, and needs-you pushes go](2026-12-05-0250-a-stalled-card-and-an-idle-board-push-and-needs-you-pushes-go.md)).
Asked whether it should be on for every board, the owner picked "On by default, still a board setting", with the note
"Hub setting not board".

## Decision

- **One switch, Hub settings › Notifications › Idle notification**, covers every board's idle push. It is on until
  turned off: settings.json says `idleNotification: false`, and unset is on (`shared/hub-settings.mjs`
  readIdleNotification, setIdleNotification). Its box posts to `/_hub/settings/idle-notification`.
- **Each board server reads it** as it checks (`board/server.mjs` checkIdle), so a change takes at the board's next
  check, at most a minute on, and wakes no session. Off, `data/idle.json` goes, so turning it on starts a fresh stretch.
- **No board has a setting for it.** It leaves Board defaults, Board settings' Overrides, `settings set` and the
  watcher's `setting` lines. The push itself is unchanged.
- **The old stored values are dropped, not carried over** (`board/migrations.mjs` drop-idle-default,
  drop-board-idle-notification): a hub default or board override left off would otherwise silence the push the owner
  asked to have on.

Amends [the Auto settings are hub defaults a board can override](2026-11-22-0130-the-auto-settings-are-hub-defaults-a-board-can-override.md),
which no longer covers Idle notification, [an idle board pushes once when it has gone idle](2026-11-04-0257-an-idle-board-pushes-once-when-it-has-gone-idle.md),
whose per-board checkbox goes, and the "Idle notification stays per board" line of
[models and land tests are Hub settings only](2026-11-18-0800-models-and-land-tests-are-hub-settings-only.md).

## Rejected

- On by default but still a board setting: the owner wants it set once, for the hub.
- Keeping a stored Off as the hub switch's value: boards could have differed, and the owner asked for on.
