# A device keeps the visuals and pictures of active tasks

Adds the rows `visuals` and `pictures` to [One table says what a device keeps, and for which tasks](2026-12-25-1050-one-table-says-what-a-device-keeps.md).
Amends [Served pages open from the worker's copy](2026-11-17-1900-served-pages-open-from-the-workers-copy.md): a visual's
copy answers before the network, and the worker answers for a board's pictures too. Takes over the visuals' half of the
clean-up in [A device keeps the prototypes of active tasks](2026-12-25-1310-a-device-keeps-the-prototypes-of-active-tasks.md).

## Context

The owner asked for active tasks' visuals, readers' reports and the pictures in their messages to be on the device, ready
to open, and gone once the task is Done. A visual opened with no signal only if it had been opened before. A picture had
the browser's own cache at most. A report was loaded from `api/run` each time.

## Decision

- **Visuals and pictures are files, not part of the sync.** Prototypes and notes ride in the sync's answer and in the
  board's saved copy, which is written whole. A picture can be 20 MB, so these two rows say where their files are under
  the board (`at`), and the page fetches them itself.
- **The threads are the list.** A visual's line and a message's attached pictures name them, and the device has every
  thread once its sync is in. The server sends nothing new. A file never changes under its name, so its URL is all there
  is to compare: a new version of a visual, or a new picture, is a new URL in a thread the sync brings.
- **One comparison keeps and cleans up** (`keepFiles` in `board/public/ui-snapshot.js`), after each sync and as the shell
  freshens another board's copy: what is saved and not called for goes, but for what an open sheet shows, and what is
  called for and not saved is fetched. Done, reopened, archived and folded need no code of their own.
- **It holds nothing up.** It starts once the sync is in, and loads one file at a time across all boards, visuals first.
- **They are saved in the service worker's cache,** which already holds visuals as they open. The worker answers a saved
  picture with nothing asked of the host. It answers a saved visual at once and takes the host's answer behind it as the
  next opening's copy, so the script the board adds to each page (`preview-frame.js`) stays current. The saved answer has
  the host's headers, so a visual is sandboxed as before.
- **Only pictures are kept of the files of a message and of each reply to it,** by the type stored with each, at their
  full size.
- **Little space:** under 50 MB free, nothing more is saved, so the boards' own copies still fit. A file the browser
  refuses, the board doesn't have, or that takes over 2 minutes is passed over until the page reloads, so no sync
  downloads it anew. Each still opens from the host.
- **A report needs no row.** Its whole text is in its thread line, since a short one is drawn there
  ([a skill runs as a reader](2026-12-25-0830-a-skill-runs-as-a-reader-and-a-report-that-fits-a-message-shows-in-the-thread.md)).
  The sheet's Report view now draws from that line at once and takes the board's answer when it comes. So a report is kept
  On the board, a Done task's too, for as long as its thread is.

The board's saved copy is as it was, so there is no entry in `board/shapes/`.

## Measured

2026-12-25, the hub board's own data:

| | Active tasks | Done, on the board |
|---|---|---|
| Visuals | 12 on 7 tasks, 2.4 MB, the largest 1.4 MB | 29 on 16 tasks, 2.7 MB |
| Pictures | 2 on 1 task, 2.3 MB, the largest 1.1 MB | 5 on 5 tasks, 1.8 MB |
| Reports, in the threads | 10 on 10 tasks, 82 KB | 17 on 17 tasks, 133 KB |

## Considered

- **Rows in the sync, as prototypes are:** 4.7 MB more in the first sync's answer and in every save of the board's copy,
  the pictures a third larger as text.
- **The network first for a visual, as before:** with the host asleep each opening waits 3 seconds for it.
- **Taking a Done task's report out of its thread:** the thread shows a short report whole, so it would have to load as
  the task opens.
