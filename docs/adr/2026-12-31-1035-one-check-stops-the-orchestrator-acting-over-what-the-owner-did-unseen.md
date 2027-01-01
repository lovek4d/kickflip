# One check stops the orchestrator acting over what the owner did unseen

Amended by [only a cancel ends a task's Start](2026-12-31-2215-only-a-cancel-ends-a-tasks-start.md): an unseen Start alone refuses no question, which keeps it.

lovek4d/kickflip#2246. Takes the place of the refusals in [Sorting an ask refuses an edit the orchestrator hasn't read](2026-11-12-1300-sorting-an-ask-refuses-an-edit-the-orchestrator-hasnt-read.md), [The orchestrator hears a message at once, the current task's first](2026-12-22-1800-the-orchestrator-hears-a-message-at-once-the-current-tasks-first.md) ("An answer doesn't cross an unread message") and [A Start the orchestrator hasn't seen holds its task staged](2026-12-30-2122-a-start-the-orchestrator-hasnt-seen-holds-its-task-staged.md).

## Context

The owner acts on a task while the orchestrator is in the middle of a turn, and its next command, decided before, goes over what they did. Each time it happened, one more check was added for that case: an edited ask, an unread message, an unseen Start. Each had its own stored fact, its own list of commands and its own words, so an answer, a Done, a Reopen, a block or a Force run was still crossed, and so was a message by any command but a thread line or a reply. The owner asked why the bug kept coming back.

## Decision

- **One stored fact.** Each task keeps `owner_acts`, what the owner did there that the orchestrator hasn't been handed, oldest first: `{did, at}` (`board/unseen-acts.mjs`). An act recorded as an event is stored as the event is (`talked.mjs` `recordEvents`), by its kind and time: a message, an edit of the ask, an answer, Done, Reopen, Cancel, a hold, a bump, and the taps that ask for a grill, prototype, visual or skill. A tap that records no event stores its own word with the change it makes: Start, Force run, and a change to what blocks the task.
- **One check, where every command passes.** `runNamed` calls `refuseUnseen` before a command runs. It refuses the orchestrator's command while any task it names has an act stored, says each act, an event's words whole, and hands it over, so a rerun goes through. Every task a command names is checked before anything is written.
- **A command is covered by being declared.** Its tasks are the arguments marked `task`, which the shared key argument is, and what its `acts`, `writes` and `names` give; `names` is for the tasks a file or a flag names. `passes` leaves out what the news could not bear on: a set that only links, `item keep`, `builder pick`, `inbox read` and a comment brought in from elsewhere. A command that only reads passes, and one that files a new task names none.
- **What tells the orchestrator takes the act off**: `inbox read`, `item thread`, a wake or `waits` that prints it, and the refusal. A wake only signals words, so those stay until they are read. A staging wait hands over the Start that opened it, and no later one. A send the owner takes back is an act no more.
- **Only the orchestrator is refused.** The board's own work, the owner's taps and every other agent's commands pass, and an agent's read hands nothing over.

## Consequences

- Sorting or readying a task no longer counts as having seen its Start: the check has already said so before the command runs.
- A refused line on a task with an unread message prints the message in place of naming `inbox read`, which saves a turn. It is read from then on, and takes its task up as `item thread` does.
- A Start already stored as unread moves into `owner_acts` when the board starts (`owner-acts-migration.mjs`).

## Considered

- **Keeping only the newest act.** A tap told by a wake would then take an older, unread message off with it.
- **Comparing the events' times with the last hand-over.** A wake tells of some events and only signals others, so one time can't say which were seen, and the bare taps have no event.
- **Counting a New ask.** Nothing can have been decided about a task before its ask arrived; its edits count.
- **The owner's bell, tags, reviewers and links.** None changes what the orchestrator should do next on the task.
