# A busy Mac stops previews nobody is using

Status: accepted (lovek4d/kickflip#2306, owner 12/31: "Whenever the Mac is busy", and "We should revisit busy on
processor then, as a whole. Not make a new rule")

Amends [a card's serve stays up while its worktree does](2026-11-12-0112-a-card-serve-stays-up-while-its-worktree-does.md):
a served build's server can now stop while its worktree is there. Its link stays.

Amended by [a task's build runs in a clean copy of its commit](2027-01-01-1433-a-tasks-build-runs-in-a-clean-copy-of-its-commit.md):
a visit starts a task's preview again on the commit it showed.

## Context

A build with a server of its own runs until its task ends, and nothing limits how many are up. The owner, 12/31: "if
we're serving something that has its own server, maybe if it hasn't been opened in more than 10 minutes, it starts
killing the oldest first until the Mac is no longer busy."

The old idle stop, removed by the decision amended here, deleted the build's entry, so its Visit link vanished and
nothing could bring it back.

## Decision

- **Use is what the relay sees.** A try port's relay keeps when a request or an upgraded connection last started or
  ended, and counts what is open, such as a live-reload socket, as in use. A preview counts from when it came up.
- **While the host reads busy** ([a busy host holds only heavy work](2026-12-31-2350-a-busy-host-holds-only-heavy-work.md)),
  the hub's tick stops one preview unused for 10 minutes, the longest unused first. Tasks' and main's alike, on every
  board. It never stops one still building, nor one a process on this host is connected to, as a run or a test would be.
  An app's build has no server, so its install page is never touched.
- **Its entry stays up**, marked `asleep` with the worktree it ran in, so its button reads as before and its link is the
  same. The audit log gets a line, and the thread none.
- **Its relay stays on the try port**, answering that it is starting. A page's visit runs the build script again in that
  worktree, in the host's turn like any Build, and the page reloads until the app answers. Any other request starts
  nothing, so a tab left open doesn't.
- It stays stopped across a hub restart. Kill, the task's end and a new Build end it as they end one that is up. A
  stopped main builds again once its branch moves.

## Consequences

- What the app held in memory, such as something half-typed, is gone when it comes back.
- A restart runs the build script again, so it takes as long as the script does in a worktree it already built in.
- A visit while the host is still busy waits for it to ease, as any build does, and the page says so.
- An idle preview uses almost no processor, so this frees memory and rarely ends a busy spell by itself.
- A process that calls the app's own port now and then, never holding a connection as the hub looks, isn't seen.

## Considered

- Stopping only while memory holds the host busy. The owner picked any busy, with no rule of its own for memory.
- Dropping the entry, as Kill does. The link would go missing again.
- Starting it the moment anything reaches the port. A forgotten tab's retries would keep starting it.
