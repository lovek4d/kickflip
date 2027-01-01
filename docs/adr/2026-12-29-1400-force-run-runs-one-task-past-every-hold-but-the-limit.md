# Force run runs one task past every hold but the limit itself

Status: accepted (lovek4d/kickflip#2186, owner 12/26: "Need a way to flag a single task to ignore pause/busy/etc. the whole seam, it just runs without the machine or usage checks.")

Amended by [Force run is a group of its own, one step above a bump](2026-12-30-2110-force-run-is-a-group-of-its-own-one-step-above-a-bump.md): a forced task goes ahead of the bumped ones in the host's line of heavy work, its lane and the orchestrator's waits too.

Amended by [A busy host holds only heavy work](2026-12-31-2350-a-busy-host-holds-only-heavy-work.md): a busy Mac holds only a task's heavy work, which a forced task's passes.

Amends:

- [A bump goes first in every queue](2026-11-19-0242-a-bump-goes-first-in-every-queue.md): a forced task goes ahead of
  the bumped ones.
- [Pause board and Pause hub pause new work by hand](2026-11-05-1849-pause-board-and-pause-hub-pause-new-work-by-hand.md):
  Pause hub leaves a forced task running.
- [The usage limit pauses the orchestrator, and the buffer pauses only the agents](2026-12-25-1145-the-usage-limit-pauses-the-orchestrator-and-the-buffer-only-the-agents.md):
  the buffer pauses every agent but a forced task's, which only the limit pauses.
- [A busy host holds only builder agents and heavy work](2026-12-29-0510-a-busy-host-holds-only-builder-agents-and-heavy-work.md):
  but not a forced task's.

## Context

A pause, a busy Mac and Maximum tasks in progress each hold every task alike. To get one urgent task through, the owner
had to lift the hold for all of them, and put it back afterwards. A bump doesn't help: it only orders.

## Decision

- **One mark on one task.** The owner's Force run, in the task's "…" menu under Bump, stores when it went on
  (`force_run` on the item). It stands until they turn it off or the task is done; a reopened task has none.
- **What it passes:** Pause hub, the usage pause at the buffer, a busy Mac, and Maximum tasks in progress. A forced task
  takes no slot, so no other task loses its place to it. It holds for every agent of the task and for its test runs and
  its land.
- **What it never passes:** its agent's own usage at 100%, a blocker, a Start the owner hasn't given, a failing test. An
  overnight triage that names the task still keeps it from the pull.
- **Heavy work still runs one at a time.** A forced task's goes ahead of the bumped ones' in the host's line, and
  stops nothing that runs.
- **One function says so.** `gateFor(gate, forced)` (`shared/usage-gate.mjs`) gives the usage gate as it stands for a
  forced task: nothing holds it but the limit. Whatever decides for one task reads the gate through it, and the readers of
  a gate take no new argument.
- **Its passes come first.** `firstIn` (`board/forced.mjs`) puts the forced launches ahead of the bumped ones. A launch
  pass stops at the first launch a hold keeps, so by then it has made every forced one. While a pause stands, a tick makes
  only the forced launches.
- **Off means held again.** Turned off under a pause, a running build pauses at its next stopping point. Turned off on a
  busy Mac, it runs on, since a busy Mac holds only starts.
- **It says so.** A bare orange bolt at the task's top right, closed or open, turns it off with a tap. A line under the
  status says what it runs past, in orange, or what it still waits for: the limit, in grey with its reset, or its
  blocker, in blue. The line shows only while the task has work to run, and a ready
  task says it runs past something only once it has started.
- **Only the owner decides it.** The tap needs a signed-in device. The orchestrator's `item force` takes the event id of
  the message in which the owner asked, and refuses without one. Code can't judge what the message says:
  whether its words ask for Force run is the orchestrator's to get right.
- **The task's own agents are let through too.** The usage-gate hook reads the board from the launch stamp, so a forced
  task's builder may start its own agents under a pause.

## Consequences

- Several forced tasks can run at once past Maximum tasks in progress, on a Mac that is already busy.
- A task taken off Force run while it builds counts in Maximum tasks in progress again, so the board can sit over it
  until one lands.
- An agent launched before this change has no board in its stamp, so the hook holds it as before until its next run.
- With Pause work at Off, a forced task still waits at 100%, where any other task's agent would start and be refused.

## Considered

- A `forced` argument on each reader of the gate. Every later reader would have to remember it.
- A confirm on the tap. One more tap undoes it.
- A Force run for the whole board. Resume and Keep going already lift a hold for every task.
