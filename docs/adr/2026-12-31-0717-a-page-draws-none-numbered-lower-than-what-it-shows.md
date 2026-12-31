# A page draws none numbered lower than what it shows

lovek4d/kickflip#2258. The sidebar could keep an older state until its next change, when a slow fetch landed after a newer pushed one. When the host's clock stepped back, boards, the hub page and Host load ignored updates until it caught up: the page and the board server ordered boards by `generatedAt`, Host load went by the time of each reading, and the hub's stamp rose only within one process.

## Decision

**A board, the sidebar, the hub page, Hub settings and Host load each come with a number from their server, saved before any answer names it, and the page draws none lower than what it shows.** No clock decides which of two answers is newer.

- **A board:** its `version`, the change number ([the board syncs by change number](2026-11-05-1819-the-board-syncs-by-change-number.md)), takes `generatedAt`'s place. `generatedAt` stays as when the board was read, for what says how old a copy is. The server orders its own builds by a count of those asked for.
- **The sidebar:** carries the hub's `stamp`, taken before it reads any state. The sidebar, the shell and the device's copy each drop a lower one, and a shell the service worker saved takes the device's newer copy over the one written into it. The stream sends a sidebar only when more than its stamp differs, and gives a page that opens later the newest stamp.
- **The hub page and Hub settings:** the same `stamp` ([the hub's stamp](2026-12-18-1810-the-hub-page-shows-the-newest-answer-by-the-hubs-stamp.md)). The hub keeps a number at or above every one given in `~/.claude/kickflip/stamp.json` (`hub/stamp.mjs`), a minute ahead so a run of answers writes once, and starts above it after a restart.
- **Host load:** the same `stamp`, taken before the host is read. A sample is a point in time, so samples stay ordered by `at`, and the hub and the device each drop those dated after the newest reading, which were taken before the clock was set back. A reading's age still goes by the clock.

Requests counted on one page stay as they are: they order only that page's own requests.

These answers carry no number. An older one can land after a newer one, and needs none because it holds no newer one off: the next read draws over it.

- **Board Settings' parts and its rules' replies** (`board/public/settings-answers.js`, `view-settings.js`): a read that a save on the page overtook is read again. The replies are read on each of the board's change signals, and every part again when Settings next opens.
- **A topic's resolved questions** (`app-questions-sheet.js`): held with the count they were asked for and only while the sheet is open, and asked again when the count differs.
- **A task's notes** (`app-reader.js`): fetched only while the device has none of them. The notes the sync brings are kept apart from the fetched ones, and the sheet draws those first when it next opens.

## Considered

- **A counter from 1 for the sidebar and the hub page.** Stamps already held on devices are clock milliseconds, so they would refuse every answer.
- **Saving the stamp at each answer.** The sidebar is read on every change, and saving ahead gives the same order.
