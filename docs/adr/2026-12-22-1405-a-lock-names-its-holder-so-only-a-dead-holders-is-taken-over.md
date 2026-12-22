# A lock names its holder, so only a dead holder's lock is taken over

Status: accepted, 2026-12-22 (lovek4d/kickflip#1876). Amends [a file lock records its holder, and a gone holder loses it](2026-11-09-2200-a-file-lock-records-its-holder-and-a-gone-holder-loses-it.md).

## Context

A lock was the directory `<file>.lock` with the holder's pid in a file `pid`. A waiter that found the holder dead removed the directory and made its own. Two waiters could both find it dead: the first took the lock over, and the second then removed the first's new lock. Both held it, and one's change was lost. With two waiters on one dead holder's lock and starting together, the audit lost a change in 640 of 795 rounds.

A lock could also be taken by age, 30 seconds, from a holder that was alive and slow. That holder then saved over the new one's change, and removed its lock as it finished.

## Decision

- **The lock holds one empty file named for its holder, `<pid>-<uuid>`.** Taking over a dead holder's lock deletes that name, which no other holder ever has, so it can't touch a lock another has taken since.
- **An empty lock is free.** A process killed in the middle of a takeover, or of letting go, leaves an empty directory, which the next taker takes at once. No guard is left behind to get stuck.
- **The lock appears whole.** A taker makes the directory with its file in it beside the lock and renames it into place. The system refuses that rename while a holder's file is there and allows it over an empty directory, so of several takers one wins.
- **A holder lets go of its own name only.**
- **A save checks its lock.** `withFileLock` gives its function `checkHeld`, which throws `ELOCKLOST` once the lock is another's. Every save in `board/files.mjs` keeps its lock fresh while it runs and calls it just before the rename, so a save whose lock was taken changes nothing.

A holder's time is its file's, not the directory's. A lock an older kickflip left, with its file `pid`, goes by age alone.

## Considered

- **A second lock, `<lock>.take`, around a second look and the removal.** It closed the race in the audit's trial, but a process killed while holding it stops every later takeover, so it needs a takeover rule of its own.
- **Renaming the dead lock aside.** The rename acts on whatever lock is there by then, so it has the same race.

## Left open

- Between a save's check and its rename there is still a moment in which the process could stand still for 30 seconds.
- While an older kickflip's process still runs beside a newer one, each sees the other's held lock as held, but for the instant an older one has made its directory and not yet written its pid. The older one takes a dead newer holder's lock only by age, and one it takes by age it removes the old way.
