# The system says whether a run is alive

Status: accepted (lovek4d/kickflip#2033, owner 12/24)

Amends:

- [A heavy command ends with the process that runs it](2026-12-24-1745-a-heavy-command-ends-with-the-process-that-runs-it.md):
  a killed run keeps its place in the line until its keeper has ended, from the moment the keeper starts, and that now
  covers a land's tests, a check's and a change's own as well as a `turn` command.
- [One heavy job runs at a time on the host](2026-12-24-0130-one-heavy-job-runs-at-a-time-on-the-host.md): an entry's
  process is no longer known by the pid in its name.

## Context

A keeper ends a command when its starter dies, since a pipe tells it so. The other direction was a guess: whoever asked
whether the run ahead was alive read a pid from a file and asked whether any process had that number. After a crash or a
restart another program can have it. The line then looks taken, and no test or land runs until someone clears it by hand.
Keeping the start time beside the pid would be a better guess, still a guess. The owner asked for a way that isn't one.

## Decision

- **A run in the line has a hold** (`shared/hold.mjs`): a file in `~/.claude/kickflip/held` that its process keeps open
  and locked with `flock`. The entry names it. The kernel lets the lock go when the last process with that open file ends,
  however it ends. Asking is trying the lock: refused, the run is alive; granted, or no file, it is gone.
- **Entries, queued asks and the land lock all go by it** (`board/land-queue.mjs`, `living`).
- **The keeper is given the open file as it starts**, so the run counts as alive until everything it started has been
  stopped. Nothing else is given it: not the command, nor anything the command starts.
- **Every hold's name is new, and it is locked before the name is readable.** So no lock is ever taken twice. That is what
  makes the files safe to delete: there is never a second lock on another file of the same name.
- **A look takes a shared lock**, so two looks at once don't read each other as the holder. A look can't cost a run its
  turn, since the run's lock was taken before anyone could look.
- **Files of holds that are over are deleted when the next hold is taken**, by whichever process takes it.
- **On macOS `open` takes the lock itself**, with flags node doesn't name. Linux has no such flag, so util-linux's `flock`
  command locks the open file. Without that command it fails, naming it, and never goes back to pids.
- **An entry an older kickflip wrote names no hold and goes by its pids**, as before, until none is left.

## Clearing a stuck line by hand

`turn` shows what holds the line, and `turn stop` or `land stop` ends it. If neither does, `lsof ~/.claude/kickflip/held/*`
names each process that keeps a hold: the run's own, and its keeper. End those and the line moves within 5 seconds. A
restart of the Mac always clears it. No file needs deleting.

## Consequences

- Reading the line stays synchronous. A look took 18 to 40 microseconds on the Mac. On Linux it starts a process.
- A stop still finds the command by its pid and start time. The hold says that a run is alive, not which process to end.
- A keeper killed outright just after it starts the command, before it has said the command's pid, still leaves the
  command running. Its starter knows no pid to stop, and a hold doesn't help with that. The line moves on.
- The other places that ask by pid (`hub/locks.mjs`, `board/land-marker.mjs`, `shared/launch-claim.mjs` and more) still do.

## Considered

- **A local socket the run listens on**, where an answer means alive. It failed its trial. A frozen holder answers only
  while the kernel has room to queue connections: the first 128 looks were answered and every one after was refused,
  which is just what a dead holder does, so the next job would have started beside it. Listening was also refused in
  Codex's sandbox with network off, and every reader of the line would have had to become asynchronous.
- **One lock file for each place in the line**, taken again by each run. Deleting or replacing it while someone has it open
  lets two runs lock two files of one name.
