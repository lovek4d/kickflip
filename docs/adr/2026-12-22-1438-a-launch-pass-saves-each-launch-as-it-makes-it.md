# A launch pass saves each launch as it makes it

Status: accepted, 2026-12-22 (lovek4d/kickflip#1879). Amends [every change to a shared file is an edit](2026-12-22-1251-every-change-to-a-shared-file-is-an-edit.md). Amended by [one test gate decides whether a build may move on](2026-12-23-0152-one-test-gate-decides-whether-a-build-may-move-on.md): a pull request's push asks its task again too.

## Context

The passes that launch agents and lands read their file (`headless-builders.json`, `landers.json`, `rebases.json`, `fixes.json`), launched every run that was due, and saved all of it at the end. A launch takes seconds, so what the pass had read was old by its second run:

- A run the orchestrator stopped while the pass launched another looked like a crash, and was launched again.
- A land stopped, or restarted with `lander`, meanwhile was landed or faulted on its old count.
- A server that ended partway through a pass lost the entries of the runs it had already launched.

A land has the same gap around its tests. A task closed or sent back to Todo while they ran was still landed, or was marked verified, blocked on a new task or given back to its builder. And two lands failing together on the same red main each read the list of main's fixes before the other had filed, so each filed one.

## Decision

- **Each launch is saved in an edit of its own**, as it is made (`board/run-files.mjs` `saveRun`). A decision stands only while the entry is the one the pass read. A launch that has a process is always saved, since that process runs; over an entry dropped meanwhile it counts its relaunches from none.
- **A pass reads each run again as its turn comes**: its entry, and whether its record is still open, stopped or paused (`buildNow`), or whether its land still waits (`landable`). The board as built at the start of the pass only says which runs to look at.
- **A land asks whether its task still has it** once its tests end, before main moves, before it waits for the owner's Merge and before any failure is acted on (`land-moves.mjs` `landLost`). When not, it ends there and changes nothing on the task but its thread, where one status line (`land-cancelled`) says that it didn't land and whether the task was closed, sent back or stopped. Without the line, whoever tapped Done while the build landed would not learn that its code stayed off main.
- **A rebase run's failing tests go on its record only while that record is the run they tested.**
- **Main's fix is looked up, filed and recorded by one land at a time**, under a lock of its own, `<site>/main-fixes`. Filing takes the locks of the questions and the item files and is too slow for an edit, so it is not done inside an edit of `main-fixes.json`. This lock is taken before any of those, and nothing that holds one of them takes it.
- **A review recorded for a newer commit while an older one posts, or is skipped, stays.**

## Considered

- **Saving an entry before its launch**, so a server that dies in between leaves a trace. The launch claim and the run's own record already hold that, and an entry with no process would read as a launch still held.
- **Holding the file's lock through a launch.** Every other launch, stop and restart on the board would wait for it.

## Left on the old way

The board's settings.
