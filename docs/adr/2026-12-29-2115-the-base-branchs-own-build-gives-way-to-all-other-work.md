# The base branch's own build gives way to all other work

Status: accepted (lovek4d/kickflip#2203, owner 12/29: "Main builds should wait back of heavy queue unless started by a
human (rebuild tap), never block work. If presently building latest, rebuild button should say “Bump” and mark the
current run as human")

Amends:

- [One heavy job runs at a time on the host](2026-12-24-0130-one-heavy-job-runs-at-a-time-on-the-host.md): the line has
  one more group, after all the others, and an entry of it that holds the turn is stopped by other work. "Nothing passes
  the head and no tap stops the holder" stands for every other entry.
- [Main serves again after the pair update](2026-11-10-0108-main-serves-again-after-the-pair-update.md): the old server
  stops once the build's next turn comes, not before it waits for one.

## Context

The hub builds a board's base branch by itself after each commit there. That build went in the line among the checks, by
when it was asked, and held the turn until its server answered or an app's script ended. A land or a check asked a
moment later waited for a build nobody had asked for.

## Decision

- **A base branch build the owner didn't start is last.** It goes after a blocked task's work too, in the order asked
  among several boards'. Its entry says so in a mark of its own, `yields`, and nothing reads it from the lack of a task.
- **It never blocks work.** While it holds the turn, any other entry that joins the line stops it, with everything under
  it. It goes back to the end and builds the branch's newest commit once the line is empty. This is no failure: the
  board reads it as waiting, and a version that is up stays up. Another board's automatic build doesn't stop it, and
  neither does an entry that runs beside the line.
- **One that had to stop the old version gives way too.** A build whose server needs the old one's port, or that refuses
  to run beside it, stops the old one first. Other work still stops that build, and only the owner's tap lets it finish
  first (owner 12/30, asked whether it may finish before other work: "No, it stops for other work here too", "Only if
  user asks for it, bump or rebuild").
- **The owner's tap makes it theirs.** On the newest commit, building or waiting, the run is marked as the owner's and
  nothing restarts: a running one gives way no more, and a waiting one goes among the owner's Build taps, as tapped now.
  While an older commit builds, the tap stops it and builds the newest. After a failure it builds the newest too, not the
  commit that failed.
- **The tap is on one run.** A newer commit that takes a waiting run's place keeps it, and so does a run the hub's stop
  interrupted. It ends as the run is up or fails.
- **An agent's retry takes nothing over.** It is refused while a build runs, and a failed one it retries still gives way.
- **`turn move` refuses one**, as nothing but the owner's tap puts it ahead. `turn now` still starts it beside the line.
- **The board's `main` says** what the build waits behind (`waits`), whether it is the owner's (`tap`) and whether it
  builds the newest commit (`newest`), which the button reads as Bump or Rebuild.

## Consequences

- On a day when the line never empties, the base branch is rebuilt only when the owner taps.
- A board whose new version can't run beside its old one may have no version up from when the old one stops until the
  line is empty or the owner taps. Its build reads as waiting, and there is nothing to visit.
- A long app build may start many times before it finishes, and each start's minutes are lost.

Considered: letting a running one finish and only putting new ones last. An app build can hold the turn for half an
hour, which is the wait the owner asked to be rid of.
