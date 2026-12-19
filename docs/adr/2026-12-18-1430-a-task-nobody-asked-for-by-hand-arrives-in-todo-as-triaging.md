# A task nobody asked for by hand arrives in Todo as Triaging

Status: accepted, 2026-12-18 (#1746)

Supersedes [New groups the orchestrator's asks under a collapsed Orchestrator section](2026-11-16-1500-new-groups-the-orchestrators-asks-under-a-collapsed-orchestrator-section.md)
and [a task the orchestrator files comes in as an ask through New](2026-11-16-1100-a-task-the-orchestrator-files-comes-in-as-an-ask-through-new.md).
Amends [a new task is triaged in one command before it is investigated](2026-11-15-0730-a-new-task-is-triaged-in-one-command-before-it-is-investigated.md),
[an approved task's splits land in Todo as staging](2026-11-22-2221-an-approved-tasks-splits-land-in-todo-as-staging.md)
and [a link to a New task opens its shut group](2026-12-15-1630-a-link-to-a-new-task-opens-its-shut-group.md).

New held two kinds of task: what the owner or someone on Slack asked for, and what the orchestrator, another board or a
nightly job filed, kept out of sight in a collapsed Orchestrator section. A task the orchestrator had just written the
title and notes for waited there for the orchestrator to triage it again, and a failed nightly run waited where the
owner doesn't look.

- **Who filed a task decides where it starts.** A person's ask (the owner's, on the board or the hub, or anyone's on
  Slack) is New. Anyone else's is in Todo, in the phase `triaging`, from the moment it is filed. The board reads the
  ask's stored `asked` and `routed` fields (`board/ask-from.mjs` `fromPerson`), never its words.
- **Triaging is a stored phase, the first of Todo's.** The row reads a grey "triaging" and "From <who filed it>": grey
  because it waits on the orchestrator, not the owner. It opens, reads and takes a reply as any task. Its intake wait,
  pick-up and `item triage`, with `--fold-into`, are a New task's. No builder or planner starts on it, and no command
  but `item triage` writes to it.
- **The orchestrator's own tasks skip triage.** `item add` files one with its title, notes and phase, with `--parent`
  too. `item add --ask` stays only for a request a task's builder or planner made, with `--by` and `--parent`.
- **A split's parts are tasks at once.** `item split` files each part staged while the Parent is staged and splits
  stage, else discussing, with its notes, Parent and blockers. No ask is filed.
- **A land files main's fix as itself.** Its ask is asked by `land` with the task that was landing, so the fix reads
  "From <ref>'s land".
- **A Claude session's handoff is not a person's.** It is drawn as an external session's message already, so it arrives
  Triaging. A schedule's fire does too, and its triage stages it, as the schedule carries the Implement.
- **A research ask is sorted as it is filed**, whoever sent it, straight into researching.
- **New is one list.** The Orchestrator section, its count and its remembered open state go, on the hub page too. The
  strip's "Ticket created" and "Added to" entries follow only a person's asks.
- **Related lines post at once.** A New task holds back the Related to line on the other task, as the owner can't open
  it yet. A Triaging one can be opened, so its lines post as it is filed.

The `triaging` migration gives the phase to each task still in New whose ask no person sent.
