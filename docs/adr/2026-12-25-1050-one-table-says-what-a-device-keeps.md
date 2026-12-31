# One table says what a device keeps, and for which tasks

Amended by [a device keeps the visuals and pictures of active tasks](2026-12-25-1800-a-device-keeps-the-visuals-and-pictures-of-active-tasks.md): a row of files is fetched after the sync, not sent with it.

Amended by [what an open task shows is synced](2026-12-31-1700-what-an-open-task-shows-is-synced.md): a task's runs are a row, and an `asked` row is a part of the copy the page asks for from where its own ends.

Amends [The board draws first, and the sync fills in the rest](2026-12-21-1500-the-board-draws-first-and-the-sync-fills-in-the-rest.md):
"nothing loads on open" now holds for what the table keeps for the task, and a thing kept for active tasks alone loads
when a Done task's is opened. Amends [A board out of reach keeps its copy or shows a landing](2026-11-06-0135-a-board-out-of-reach-keeps-its-copy-or-shows-a-landing.md):
an archived task's notes once opened are kept only until the next sync after their sheet closes.

## Context

What a device keeps was spread over code of its own for each kind: threads and notes each had their own stamping,
patching, filling, saving and reading back, on the server and on the page, and nothing named which tasks a kind was kept
for. Prototypes, visuals, reports and pictures are to be kept too, for active tasks only, which would have added a copy
of all that for each. And the notes the sheet saved as they were opened were never deleted.

The owner asked for "a formal active lanes sync category for things to keep in one or another category".

## Decision

**`KEPT` in `board/public/ui-enums.js` is the table**, a row for each kind of thing. The page loads the file as a script
and `board/page-enums.mjs` runs it for the server, so both read the one table.

| Row | Kept for (`keep`) | A patch sends (`sent`) |
|---|---|---|
| `threads` | On the board | the lines added since |
| `notes` | On the board | it whole |
| `questions`: an unresolved question's context and options | the question while it is unresolved | with its question |

- **The categories are rules, in `KEEPS`:** *Active lanes* keeps a thing while its task is in In Review, In Progress or
  Todo; *On the board* while its task is on the board, Done too. The board itself, its tasks and its archived tasks' names
  are no row: a device always has them.
- **Questions follow no task's lane,** so their row has a rule of its own. Some are on topics that are no task's.
- **Everything else goes by the row.** On the server `keptOf` reads the things the table calls for, and `stamp`,
  `patchSince` and `syncAnswer` run over the rows. On the page `takePatch`, the fill, `copyOf`, `readCopy` and the shell's
  `syncCopy` do. A thread's appends are the one difference between rows, and `sent: 'lines'` holds it. A new row is its line
  in the table and how the server reads it (`sync.mjs` `READ`), and a redraw if an open view shows it (`B.redraws`).
- **Cleaning up is one rule:** after a sync, what the device holds is what the table says for the board's tasks now. The
  saved copy is written by it, the page drops what it no longer calls for (`dropUnkept`), and the answers saved as a thing
  was opened (`opened`, notes' today) go by it too (`dropOpened`). No code watches for a task moving to Done or being
  reopened: its thing leaves the server's rows and the page's by the lane, and comes back whole as a new one.
- **What is being looked at stays** until its sheet closes; the sync after that deletes it. A load that didn't reach the
  board cleans up nothing, as that is when a saved answer is needed. Settings' and the hub page's answers, in the same
  store, are no task's and stay.
- **Moving `notes` to Active lanes is one word.** `threads` stay On the board: a page knows a part of the sync has come by
  its tasks having their threads (`owedParts`), and an open Done task's thread draws from them.

The saved shape is as it was, so there is no entry in `board/shapes/`.

## Measured

On a copy of the hub board, 2026-12-25, the old code and the new on the same data. The first board, both sync answers,
an empty patch, a patch of everything and `data/sync.json` are the same bytes. Times are the median of 45 requests to
each, alternating between the two, on a busy host (load 11), so they compare the two and say little of a quiet host.

| | size | before | after |
|---|---|---|---|
| active tasks' answer | 2,084 KB | 85.1 ms | 85.1 ms |
| Done tasks' answer | 5,125 KB | 135.1 ms | 135.5 ms |
| a stamp with nothing changed, alone (300 runs) | | 16.2 ms | 16.4 ms |

## The owner's answers

Done tasks' notes stay on the device: dropping them saves 1.3 MB of about 8.4 MB, and every Done task opened on a wide
screen would show Loading… beside it. Active tasks' prototypes, visuals, reports and pictures are to be kept for the
Active lanes; each comes as a row of its own later. Copies of pages once opened are cleaned up by the same rule. The
service worker's copies of visuals and prototypes (`hub/sw.js`) aren't in this change: they come with the first row that
keeps pages.

## Considered

- The server naming each row's category in its answers, with no table on the page: the page would hold what it can't judge
  until an answer comes, and every answer would grow by it.
- A list on the server of what the device should drop: a second record of what the lanes already say.
