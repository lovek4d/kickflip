# The hub stays one process, and logs what stalls it

lovek4d/kickflip#2216, 2026-12-31.

## Context

On an 18-core Mac at load 155 to 189, a bare answer from the hub took 131 ms in the middle case and 23.7 s at worst, while a bare node server beside it stayed at 1 to 5 ms. The report suggested a worker, or a process of its own for the clock jobs. Nothing in the hub's log said what it had been doing.

A profile of a scratch hub, and timings of this Mac's own board files, found repeated work: files that hadn't changed read and parsed again on every 15 second tick. The freezes themselves weren't reproduced, as nobody made that load to test with.

## Decision

**The hub stays one process on one thread, and does less.** [A task's worktree is looked at only once its commits moved](2026-12-31-1020-the-hub-looks-at-a-tasks-worktree-only-once-its-commits-moved.md), and the two checks that let nobody else run read only what moved:

- **The sessions check** wants the end of each watched log. It read every day file of each and counted the newest's lines. `shared/retention.mjs` `endCursor` reads the newest day's file alone, once its mark moved.
- **The logged-out check** wants the logs of open runs. It dated every agent record on the host. `hub/login-error.mjs` `openRunLogs` keeps a folder's answer until the folder moves, and passes over past runs' records, which are all of runs that ended.

**What is made of a folder is kept by the folder's dates** (`board/files.mjs` `folderKeeper`). Every record is saved by a rename into its folder, which moves them. Linux dates a change by the clock's tick, a few ms long, so two saves in one tick leave the same dates: a value made within 2 seconds of the folder's last change is used and not kept.

**A stall writes a line in the hub's log** (`hub/stall.mjs`). A heartbeat is due every 200 ms. One more than a second late writes how late, the processor time and major page faults of the gap, the host's load, and the clock jobs and requests that were under way in it:

    stalled 3.2 s: processor 2.9 s, major page faults 12, load 155.0; under way: tick, GET /_hub/api/hub

Processor time near the gap's length is the hub's own work. Little of it is a wait for the disk or a core, or the Mac asleep. The names say what was under way, not which function held the thread: that takes a CPU profile. A request counts until its answer's head is sent, so an open stream isn't named, and its query is left out.

## Measured

One pass of each check on a scratch copy of ten boards with 354 open tasks, median of 5 or 15. Provisional: other tests ran beside it, at load 12 to 13.

| | before | after |
| --- | --- | --- |
| the look at each open task | 1188 ms, 1161 of processor, 400 MB parsed | 56 ms, 11 of processor, 1.9 MB parsed |
| the sessions check's line counts | 21 ms, all one hold | 7 ms |
| the logged-out check's records | 21 ms, all one hold | 0.1 ms |

## Considered

- **A worker for the parsing.** What it parsed would be copied back to the thread that answers, at about the cost of parsing it, and the repeated work would still load the Mac.
- **A process for the clock jobs.** They share the hub's server table, stream and session state, so it is a large change, and it moves the work instead of ending it.

## What would reopen it

Stall lines that still show long holds with processor time close to their length. The next reads to end are `listBoards`, which parses every board's item file on each call, and the manifest and settings files, read on each request.
