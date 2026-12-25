# A task's close ends its waiting script

The owner asked which of the scripts still waiting on Done tasks were worth running. None were, and some stopped processes by number, which macOS reuses, so a late Run could have ended something unrelated. Closing a task declined its waiting script since lovek4d/kickflip#1307, by writing a decline at the close, which left every offer on a task closed before that still waiting.

- **The state is worked out, not written.** An offer that is its task's newest, never run or declined, and made before the task's latest close reads `closed`: "Not run: task closed", grey, its text readable, with no Run or Decline (`scriptStateOf`). The close is the stored `closed_at`, or the owner's Done tap before the board stores it (`lastClosedAt`). So offers on tasks closed long ago, archived ones included, need no migration, and no close writes a decline.
- **A reopen keeps it ended.** `closed_at` outlives a reopen. The orchestrator offers the script again if it is still wanted. One offered after the close waits, since the orchestrator does offer one on a Done task.
- **A run under way goes on** and reports its result.
- **The orchestrator hears of it** when a close other than the owner's own Done ends an offer: the closing command's output names the task and says the script wasn't run. The owner reads that on the offer itself.
