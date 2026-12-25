# The Close switch lets the orchestrator mark a task Done

Amended by [every close goes through one place, which stores why](2026-12-25-2330-every-close-goes-through-one-place-which-stores-why.md):
a split's Parent and a replaced task close by the same switch, and the refusal for an ask no build ran on is gone.

[The orchestrator cannot close a task](2026-12-06-2100-the-orchestrator-cannot-close-a-task.md) removed the close and
left it for "an Autonomous permission ... behind one permissions seam" later. That seam now exists
([the Autonomous switches are one permissions seam](2026-12-12-1107-the-autonomous-switches-are-one-permissions-seam.md)),
and the owner settled a Close switch, off by default, for this.

## Decision

- **The switch.** `auto_close`, action `close` in `allowed(site, action)`: a Board default with a board override, in the
  Autonomous section, off until set. Only the owner's tap changes it.
- **The command.** `item set <key> --done --text "<why>"` returns, for the orchestrator alone; a launched agent is
  refused. It takes no `--force`, `--split-into` or other change. Off, it is refused, saying the switch is off.
- **When the orchestrator closes.** A task that owes the owner nothing to read, decide or do: superseded, dropped, or
  work a check shows is done. An answer or report they asked for still ends `--close`, waiting for their Done.
- **What the board refuses.** A task already Done, one the owner reopened, one with an open question, one waiting on the
  owner's step or a release, and one an agent still runs on. Each of these is the owner's word, or work in flight.
- **What it leaves.** The closing words, a "Marked Done with the Close switch on" line, and an audit record on the task
  (`close-on-switch`, its inputs naming the switch): a call that names a task is a record on its thread
  ([a call that names a task is a record on its thread](2026-12-07-1758-a-call-that-names-a-task-is-a-record-on-its-thread.md)),
  which `audit <key>` prints.
- **An ask no build ran on** closes too: the refusal that kept it waiting on the owner is for the board's own close of a
  split's parent.
