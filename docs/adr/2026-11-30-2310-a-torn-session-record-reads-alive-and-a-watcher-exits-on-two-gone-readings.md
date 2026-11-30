# A torn session record reads alive, and a watcher exits only on two gone readings in a row

A watcher on a live session kept exiting with no output (about 7 h, 8.5 h, then 13 min). Claude Code rewrites `~/.claude/sessions/<pid>.json` in place, so a read between the truncate and the write sees an empty or half-written file. `sessionRecords` dropped such a file, the watcher's one-session `liveSessions` got no records, and `sessionGone` read the session as gone. Heavy swap widens that window; the `ps` timeout path was already covered by `docs/adr/2026-11-03-2010-a-watcher-exits-when-its-session-dies.md`.

**A reading that can't be trusted is unknown, not gone.** `readSessionRecords` in `hub/live.mjs` reports a read as torn when the sessions folder can't be listed (other than not existing) or a record file named for a pid that still runs won't parse. `liveSessions` then returns null, the same "unknown" `ps` gives, so every reader of it (the watcher, `isListening` and `listenState` in `hub/boards.mjs`, start, resume, stop) already skips or trusts a running watcher instead of reading gone. `processStarts` is unknown too when `ps` answers without a pid that signal 0 shows running, and `parentOf` is unknown when `ps` answers with nothing for a pid that runs.

**The watcher exits on the second gone reading in a row.** `confirmed` in `bin/wait-events.mjs` wraps the watcher's check; a reading that says not gone resets it. The watcher checks every 2 s, so a reading is a tick apart.

**The reason is recorded, not printed.** `sessionGoneWhy` returns which check read gone (the watcher's parent or the shell's parent changed, the shell no longer runs, or the session isn't in `liveSessions`), and the watcher writes it to `watcher.json` as `gone_by` beside `exited_at`. Stdout would wake the session with text to act on.

Considered:
- retrying the record read inside `sessionRecords`: narrows the window but a read can still land in it, and the board's other readers would still see a drop.
- treating only the watcher's one-session read as unknown: the board's listening dot would keep flashing not listening on the same torn read.
