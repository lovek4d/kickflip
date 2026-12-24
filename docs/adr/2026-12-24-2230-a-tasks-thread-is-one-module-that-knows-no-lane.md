# A task's thread is one module that knows no lane

#2006. A Done task's thread lost its agents' rows: its status lines stood alone, with no run to fold into, because the board's build skipped a Done task's run records. An archived task's thread had the rows but no subagent tallies, as the server gathered its inputs a second time, and the command line's `item thread` gathered them a third. The owner: "All lanes should get the same thread structly" and "Can we make it dry? Thread should be a module outside of the lane logic".

## Decision

- **One way in.** `board/thread.mjs` `threadsOf(stored).read(key)` makes the thread of a task or an ask from the board's stored data and its key. It gathers everything itself: lines, events, the asks folded in, questions, run records, subagent tallies, the land under way, the names of tasks. `threadOf`, which draws it from those parts, is called only there, through [the thread cache](2026-12-09-1325-a-rebuild-recomputes-only-the-threads-that-changed.md) when there is one.
- **It knows no lane.** It takes no lane, phase or "archived", and imports nothing that works a lane out (`thread.test.mjs` walks its imports). What it reads of the task's entry are facts that stay true in any lane:
  - when it closed: `closed_at`, unless `reopened_at` stands (`land-records.mjs` `closedAt`), or the owner's Done tap before the board stores it;
  - whether its ask was sorted: `sorted_at`, or `todo_phase` or `closed_at` for a task that left Todo or closed before it was. Every task leaving Todo keeps a `todo_phase` (`cards.mjs` `placeIn`), one with no phase stored the one it would come back to, so an agent's ask filed held isn't left waiting.
- **Every reader uses it.** `buildBoard` reads each task on the board; `snapshot.mjs` `storedThreads` reads an archived task or an ask for the server's `/api/thread`, and any task for `item thread` and the Linear mirror, which leave out the entries run records make, as they did.
- **A reader of a few threads reads only what they hold.** `storedThreads` takes the keys, reads the files they share once for them all, and of the run records, thread files and replies only those these threads read (`thread.mjs` `inThreads`). One pass of the Linear mirror is one call.
- **Closing is the only difference.** It ends the messages' waiting as [a close leaves an unanswered message waiting](2026-11-28-1200-a-close-leaves-an-unanswered-message-waiting.md) says, and every run that started before it, with what that run waited on. A task that landed and still owes something can run another since.
- **The waits read the same thread.** The build made each thread twice, once for the waits with no agents and no topic, once for the page. It makes one now: in it a message picked up reads working since its pickup, and `onTopic` draws that for the page by [the orchestrator's topic](2026-12-14-2330-the-orchestrator-works-on-one-topic-and-its-line-releases-it.md). A topic that moves computes no thread again.
- **An ask gone from the events log keeps its lines** in its task's thread. The board dropped them and the archive showed them.

## Records of a landed task

A task stored in Done is drawn In Review while it owes an owner's step, a release or a Next. With its records unread, `planningOf` found no finished planner after the owner's request and said the task was prototyping, and `prototype-overdue` was raised for it.

- **Every task's records are read**, and `planningOf` always reads all of them.
- **A task is drawn without its agents only when it is also drawn in Done.** `buildBoard` draws a task stored in Done with none, and draws it again with its records when it comes out in another lane.

Considered: working out from the stored entry which landed tasks still owe something, and reading only those tasks' records. It repeats what `workItem` decides, and the thread needs the records of every Done task anyway.

## Cost

`files.mjs` `readKept` reads a record again only when its file's stamp (inode, size, mtime) moves, and hands back the same frozen object until then, so the thread cache keys a record by identity, as it does a line. A finished run's log is read once in a server's life for its subagents (`run-log.mjs` `subagentsOf`), which now looks for its lines in the file's bytes rather than making the whole log text.

On a copy of /hub-orchestrator's data (352 tasks, 280 of them stored in Done, with 377 run records and 549 MB of logs), run alone on the host, three processes each, before and after in turn (the first process of all ran on cold files):

| | Before | After |
|---|---|---|
| a warm read, median of 25 | 233 / 146 / 134 ms | 146 / 139 / 135 ms |
| a warm build, median of 25 | 109 / 74 / 68 ms | 71 / 70 / 70 ms |
| a server's first read and build | 781 / 452 / 405 ms | 844 / 903 / 708 ms |

A warm read and build costs the same. A server's first one reads the Done tasks' logs, once.

Threads read without building the board, on a later copy (353 tasks, 70 of them open), run alone, three processes each in turn:

| | Before | After |
|---|---|---|
| one thread for `item thread`, median of 40 | 8.9 / 8.0 / 8.6 ms | 13.6 / 13.5 / 13.3 ms |
| one mirror pass over the 70 open tasks, median of 5 | 667 / 615 / 536 ms | 32 / 33 / 29 ms |

One thread costs 5 ms more: it also reads its run records and what says where each message stands, which the earlier `item thread` left out.

## Every thread, before and after

On that copy the board built by the code before and after, thread by thread:

- Of 353 threads, 86 are the same: every one in Todo and In Progress, and 16 Done tasks'. The other 267 are 262 Done tasks' and 5 landed tasks' still In Review.
- No thread lost a line. The 267 gained 764 agent rows, 241 build summaries and 190 lists of judgment calls. Their status and reviewer lines gained the run they fold into, and some lines of the board's own now name a run's section.
- 7 tasks' cards changed. The 5 In Review have their agents again, and 2 of them no longer read as prototyping; nor do 2 Done tasks.
- What `item thread` prints and the mirror copies is the same for all 353.
- 191 archived tasks' threads, about every eleventh, read by themselves are what the board's build makes of them.

Amends [a run's subagents read from its log](2026-12-09-2046-a-runs-subagents-read-from-its-log.md), whose Done tasks counted none, and [boot lists replies once and skips Done cards' agent files](2026-11-16-0200-boot-lists-replies-once-and-skips-done-cards-agent-files.md).

A page's saved copy of a Done task's thread needs no new shape: the page draws it as it was, and the sync sends the thread whole once its hash differs.
