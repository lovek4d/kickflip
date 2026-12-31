# An export carries each file's time, and the import sets it

`kickflip import` wrote every file anew, so each had the minute of the import. Whatever the board dates by a file then read wrong after a move. [A reply's time is stored, not its file's date](2026-12-29-1417-a-replys-time-is-stored-not-its-files-date.md) mended the replies, and this mends the rest.

- **`times.json` beside the boards' files** in either export holds when each was last written, in milliseconds since 1970, so the time zone of neither host matters. A zip's own dates are local and in 2 second steps, and what a .tgz keeps depends on the host's tar, so neither is used.
- **The import sets each file's time as it unpacks it,** before a migration edits any. It is right to the microsecond.
- **An export with no `times.json`,** from an older kickflip, imports as it did, each file with the import's time. An older kickflip reads past the file.
- **A script's saved time is stored.** Board Settings tells the owner when a saved script changed, a fact, so `saved.json` beside kickflip's copies holds it for each. A script saved before this, or written by hand, reads its file's date.

What reads the time of a file an export carries, and whether that time is enough:

| Reader | What for | Enough |
|---|---|---|
| `board/reply-files.mjs` | when a reply was written | stored; the file's only with none stored |
| `board/script-homes.mjs` | when a script was saved | stored; the file's only with none stored |
| `board/scripts-to-repo.mjs` | which board's version of a script is newest | yes, it orders them |
| `hub/try-main.mjs` | whether main's build script changed since its build | yes |
| `hub/leftovers.mjs` | which build logs in `data/try` are old enough to clear | yes; after an import they were kept for their whole term again |
| `shared/retention.mjs` | which day a log from before day files belongs to | yes |
| `hub/hub.mjs` | which board changed last, the one a new device opens when several need the owner equally | yes |
| `bin/standing-words.mjs` | whether a session was compacted since it was told its waits | yes; no session moves |
| `board/server.mjs`, `board/prototype-page.mjs` | the version in a page's or picture's address | yes, it only has to differ after an edit |
| `board/files.mjs`, `shared/file-mark.mjs` | whether a file changed since it was read | yes, within one process |

A run's log is in the hub's `logs/`, which no export carries, so what reads its time (`shared/run-log.mjs`, `board/snapshot.mjs`, `board/earlier-run.mjs`) finds no log after a move. When a finished run ended is stored with its record.

Considered: setting the dates in the zip and reading them back. They would be off by up to 2 seconds, and by hours in another time zone.
