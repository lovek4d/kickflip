# What an open task shows is synced

Amends [One table says what a device keeps](2026-12-25-1050-one-table-says-what-a-device-keeps.md) with rows a page asks for, [The board reloads on a change signal](2026-10-29-1639-the-board-reloads-on-a-change-signal.md) with a second signal and at most one send a second, and [Activity loads its earlier steps as the owner scrolls up](2026-12-25-1400-activity-loads-earlier-steps-as-the-owner-scrolls-up.md): an active task's run has no poll.

A run's notes and activity, a build's output and a script's were read from the host as their sheet opened, then again every 2 or 3 seconds, so with no signal they showed nothing. A running run's sheet cost about 18 MB an hour, as each read sent the latest 200 steps again. The owner asked for everything in active tasks to be synced, the build logs with it if the bandwidth allowed, a send at most about once a second and fewer with no activity.

## Decision

**Each run of an active task rides the board's sync** (`KEPT`'s `runs`): its notes, what it was told, how many logs it has and whether one still grows. A patch carries only the runs that changed. Its report isn't repeated there, as its thread line has it.

**What logs hold is asked for, from where the page's copy ends** (the `asked` rows `activity` and `outputs`). `GET /api/logs?held=` names each log and a place in it: a run's log and byte, or the byte an output's last line begins at. The answer is what came after. The page names the place, so the server keeps no list of what it sent, and a restart or a phone that slept loses nothing. A step has no change number, as a run would put hundreds of them on the board's.

- **Read by what it gained.** A log is read from that byte on, so an answer costs what the log gained and never its whole length.
- **A log that grew is heard, with no poll.** Agents, scripts and builds write straight to their files, so the board server watches each file a page asked for that still grows. A folder's watch is silent while a writer keeps a file open. Most of an agent's log is tool results no page shows, so only a new step counts as news.
- **Two signals, one send a second.** `change` is the board's, `grew` a log's, on which a page asks only for its logs and redraws no board. The first after a quiet spell goes at once, and what follows within a second goes together at its end. With nothing to say, nothing is sent and no timer runs. A tap's own answer waits for neither.
- **The sheets draw from the copy** and again as it takes on more. They poll no more. A Done task's run and a log of no active task are still read from the host.

**The caps:** the copy holds a run's newest 200 steps and an output's newest 64 KiB, in whole lines (`ui-live-logs.js`). Scrolled up, a sheet asks the host for what came before, and the copy keeps that until the sheet follows its end again. Offline it says the earlier part is kept on the host and will show once you're back online.

**Offline, a thing that was still growing says as of when it was read.** One the device has no copy of has one line in its place, `onceOnline`: "The output will show once you're back online." Every place that can't show anything uses that line, as Host load does. It is never an empty list or an error.

**Each run's activity and each output is a saved record of its own** on the device, beside the copy's other records ([The device saves only what changed](2026-12-31-1640-the-device-saves-only-what-changed.md)), so a new step writes only its own run's.

- **A log's place is in the record with its steps or lines**, so a save cut off halfway keeps the ones before it both, and the next read neither skips nor repeats any.
- **A read that brought nothing to show writes nothing**, though it moved the place on and has a later time. What is saved keeps the place and time it was saved with, so a page opened offline says as of the last read that brought something.

**A board not on screen** catches its logs up with its own sync, at most once a minute, and not as they grow. Its copy is saved before they are asked for, and what they gained in a save of its own, so a read of them that fails or never answers costs the copy nothing else.

**It all goes with the task.** A closed task's runs and logs leave the device at the next sync, by the table. Raw logs never sync, only the steps and lines the sheets show. No text is masked: the sheets showed the same text before, over the same tailnet.

**An active task's resolved questions ride the sync too** (`KEPT`'s `resolved`), and the board still leaves them out. A Done task's are read from the host as before.

**The skill menu and Hub settings' devices are the last answer the device had** (`pageCopy.answer`), read by the app as it opens. Skills are read each time it opens, since nothing tells the page one changed.

**An archived task keeps its thread as it was last opened** (`openedThreads`), as of its time, for the last 20 opened on each board. The archive is no part of the copy, so nothing else would keep it.

**What only the host has says so by the same line**: Done's older tasks and a search's matches among them, what Exit would stop, and the repo and branch lists. The two lists ask again every 4 seconds until the host answers (`onceBack`), as their sheets hear nothing of the link. Tasks the page already holds all show.

## Measured

On a copy of the kickflip board, the same data before and after:

| | Before, gzip | After, brotli 5 |
|---|---|---|
| First load, all of it | 2.62 MB | 2.48 MB |
| Of it, what this adds: runs, resolved questions, logs | | 123 + 31 + 222 KB |
| One change, a thread line | 1,500 B | 1,398 B |
| One change, the Mac's time on a busy host | 119 ms | 114 ms |
| A running run's open sheet | 18 MB an hour | nothing beyond the sync |

85 minutes of agent logs replayed a second at a time: 829 sends, each a 318 B answer to a 139 B request, read in 0.5 ms at the median. At the 1,256 sends an hour of a busier evening that is 0.6 MB an hour before the network's own overhead. No phone was measured.

One new step gives the device's storage 31 KB to write: its run's record, 25 KB at the median of 39 real runs and 63 KB at the most, and the copy's head, 6 KB with 435 tasks. All 39 runs together are 1.1 MB, which one record for them would write at each step.

## Considered

- The activity as an append list of the sync, as thread lines are: every step would raise the board's number and write its sync file, and a page away for an hour would be owed a list the server had to keep.
- The host pushing the steps down the stream: a hidden page would be sent what it can't use, and the hub would carry each board's logs.
- One signal for both: each agent step would load the board.
- Every log on every board, live: most of the bytes would be for boards nobody is looking at.
- A guesser of secrets over the synced text: it would miss some and hide what isn't one.
