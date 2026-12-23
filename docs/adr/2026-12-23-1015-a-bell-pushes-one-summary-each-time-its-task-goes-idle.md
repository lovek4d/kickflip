# A bell pushes one summary each time its task goes idle

#1920. The owner: "Notify me should only notify once a task reaches an idle state, and have the orchestrator summarize a single notification".

Replaces the part of [a bell pushes every change on its task, and little else pushes](2026-12-20-2050-a-bell-pushes-every-change-on-its-task-and-little-else-pushes.md) that says when a bell pushes and what it says. Its other rules stand: the bell is its own field, set from the "…" menu and taken off by the lit bell, every push carries the task's one tag, and little else pushes. Amends [a "let me know when" reminder pushes once](2026-11-26-2200-a-let-me-know-when-reminder-pushes-once.md) for a belled task.

Every push already carried one tag so that a newer one would replace the older, but an iPhone shows each one separately ([a push closes the older notifications under its tag](2026-11-15-2230-a-push-closes-the-older-notifications-under-its-tag.md)). Sending fewer is all the board can do there.

## Decision

- **A task is idle when it can't go on without the owner, or it is Done** (`board/left-idle.mjs standingOf`). The owner owes its next step, and no agent runs or is due, no land or merge is under way, and nothing on it waits on the orchestrator. A task ready for a slot, blocked, paused, or with a teammate for review isn't idle. One that is blocked or paused is idle when the owner owes it something anyway. A question asked while other work runs waits for that work.
- **One push each time it goes idle, until Done** (`board/bell-step.mjs bellStep`). More work, or the orchestrator owing the task something, ends the stretch, so the next idle moment pushes again. Within a stretch nothing pushes twice: not a changed count of questions, nor a later summary. The orchestrator taking up the task as its topic holds a push back and starts no new stretch. The owner's own Done pushes nothing.
- **The orchestrator writes the words**: what the owner needs to do, then what happened since the last push, in one to three short sentences. They are a stored field, `bell_summary {at, text}`, given as `--summary` with the `thread` line or `reply` that ends its turn, or alone with `item summary`. Nothing is read out of a message. A message without one goes through, and on a belled task the command's answer asks for it.
- **A summary counts only when written since the last work on the task.** `data/bell-stages.json` keeps when work was last under way (`busyAt`), and sending a summary uses it up.
- **Idle with no summary opens a `summary` wait**, which wakes the orchestrator at once. This is mostly a land, which closes a task with no words after it. The wait ends once the summary is written, or once work starts again.
- **When the orchestrator can't write, the board's own words go at once** (`hub/sessions.mjs orchestratorOut`): Claude's usage is past the pause line, it is logged out, or the hub can't start it. While it is only busy, asleep or starting, the push waits. No timer sends one ([no push fires on time passing alone](2026-12-17-2340-no-push-fires-on-time-passing-alone.md)).
- **Pause board and Pause hub don't count as out.** They hold builds, and the orchestrator still answers under them.
- **What needs the owner always goes; Done goes only unseen**, as before.
- **A reminder on a belled task pushes nothing of its own.** The bell's push stands for it and clears it. When the owner's own Done ends the bell, a `done` reminder still goes, since they asked for it.
- **Turning the bell on pushes nothing for the state the task is in.** A stage stored in the older shape is read the same way, so an upgrade pushes nothing for a task already waiting on the owner.

## Considered

- **The plain words first, then the summary.** No: a push that replaces one under its tag alerts again, so it would alert twice.
- **The builder's own summary after a land.** No (owner): the orchestrator writes it, and is woken only when it hasn't.
- **Refusing a line on a belled task with no `--summary`.** No: many lines don't leave the task idle, and the wait catches the one that does.
