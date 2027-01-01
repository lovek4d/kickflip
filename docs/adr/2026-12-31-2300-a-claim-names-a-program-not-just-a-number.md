# A claim names a program, not just a number

A launch claim and a landing marker held a bare process id. A host gives an ended process's id to a later one, so a stop
could signal a program the board never launched, and a claim could refuse a launch or `builder done` for as long as that
program ran. A board moved to another Mac brought claims naming the old Mac's processes.

## Decision

- A claim keeps when its process was claimed or launched, as a landing marker does, and both are asked one way
  (`hub/live.mjs startedAs`): the process is the one noted only if it had started by then.
- One noted before this boot holds nothing, whoever has the id now.
- A launch, a stop and `builder done` ask when the process started. A stop that ps gives no answer signals nothing and
  says so; a launch takes such a claim as held.
- The other readers of a claim, which only show or keep something, ask signal 0 and the boot, which need no ps.
- An export leaves out `data/launches/` and `data/unstopped-agents.json`, which only name this host's processes, and an
  import drops them from an older export. The board migration `moved-claims` drops the claims a host already has that
  name no agent of its own.

The other files that hold a process id, such as run records and `landers.json`, keep it beside state the board needs, so
they move with the board.
