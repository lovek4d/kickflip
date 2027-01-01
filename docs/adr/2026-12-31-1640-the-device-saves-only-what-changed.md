# The device saves only what changed

Amended by [What you change goes straight into the device's copy](2026-12-31-2130-what-you-change-goes-straight-into-the-devices-copy.md): the copy has no drafts, and a second store in the database, `mine`, holds what the owner changed. A save of the copy rewrites nothing there, and removes only the sends its board has answered.

Amended by [What an open task shows is synced](2026-12-31-1700-what-an-open-task-shows-is-synced.md): each run's activity and each output of an active task has a record of its own too, compared by what it holds, as each read of a log makes it another object.

A board's saved copy was one record with everything in it, 12.7 MB on this board, so one new line in one thread wrote it all again ([the saved copy waits for the page's own check](2026-12-26-1345-the-saved-copy-waits-for-the-pages-own-check.md) made that at most every 15 seconds). The owner, 2026-12-26: "For now, file a task to save only deltas for performance fun".

- **A record for each thread, each task's notes, each task's prototypes and each card**, and one for each other field of the board, in the store `records` (`board/public/ui-snapshot.js` `saveBoard`). A head beside them holds the shape, the change number, the cards' order, what the copy still owes and the name of the save that wrote it.
- **What changed is what is another object.** A patch leaves what it doesn't change the same object in the page's memory, so a save compares each part with the one it last read or saved, and nothing else has to say what changed.
- **The head and its records are written in one transaction and read in one**, so a page never opens on a mix of old and new. A save cut off halfway, or one a full phone refuses, leaves the copy before it whole, and the next save writes all that was missed.
- **A save writes only the changes while the stored copy is the one this page last read or saved.** Over another tab's it writes everything, but leaves a copy that is newer, or as new with nothing owed. The catch-up of the boards off screen (`syncCopy`) saves the same way, so it no longer writes an older copy over one saved meanwhile.
- **The old store is dropped** as the page first opens the new one, and each board loads whole once. The old copies aren't carried over: a phone with little room would have to hold both at once, and one that couldn't would never save again.

## Measured

On a copy of this board's data, 435 tasks, 2026-12-31, with nothing else running on the Mac. Each time is a median, and a range is two runs'.

| | One record | A record for each |
|---|---|---|
| Given to storage for one new line | 12.7 MB | 0.07 MB |
| For a busy minute (16 new lines, 4 saves) | 50.7 MB | 0.41 MB |
| Written to disk by Chrome for each save | 5.3 MB | 0.3 MB |
| A save, Safari on a simulated iPhone | 137 to 152 ms, holding the page 21 to 23 | 5 ms, holding it 1 |
| Opening, mount to the copy on screen, the same Safari | 54 to 57 ms | 58 to 64 ms |

**The cost is 4 to 7 ms at each opening**, from reading some 1,360 records where one was.

## Considered

The times here were taken while the Mac was busy, so they only compare with each other.

- **One record for each task**, with its card, thread, notes and prototypes: about 6 ms quicker to read, but a new line would write that task's notes and prototypes again too.
- **The records as JSON text:** slower to read in Safari, 36 to 43 ms against 28 to 31.
- **Starting the read as the board view is made:** no gain, as the view mounts about 1 ms later.
- **A log of changes over a whole copy:** it still writes the whole copy each time the log is folded in.
