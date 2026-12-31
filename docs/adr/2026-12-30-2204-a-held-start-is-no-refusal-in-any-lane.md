# A held start is no refusal in any lane

Supersedes in part [a refused start returns the card to ready](2026-11-16-0500-a-refused-start-returns-the-card-to-ready.md): its "A hold refuses no Todo card" now covers a task in every lane.

An Unblock on a task In Progress starts its build at once. While the Mac was busy, or work paused, its thread said "Couldn't start" in red and the orchestrator was asked to fix it, though nothing had failed.

- **A held start says it waits.** `startBuild` leaves every start a block, a pause, a busy host or a stopping server holds to `leaveReady`, which writes "Start paused: …" or "Start blocked: …". No fault line and no wait. A start refused for any other reason still reads "Couldn't start".
- **The restart starts it.** A Todo task is the pull's. One In Progress is `launchesDue`'s restart, once nothing holds it.
- **A build a block stopped is restarted, whatever the task shows.** The restart found only a task that owes a Next, so one with a pull request or a pushed branch would have waited for good. A held start keeps the block's mark, `hold_stopped`, on the main record, and a task with it is stuck as one that owes a Next is. The next build's record replaces it.
- **No refusal line records a hold.** A line's `hold`, on older threads, still keeps it from standing as a refusal.
