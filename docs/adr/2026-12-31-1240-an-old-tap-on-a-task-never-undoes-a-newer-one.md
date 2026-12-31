# An old tap on a task never undoes a newer one

lovek4d/kickflip#2257. The owner: "They should align with latest timestamp write wins, so if I tap it at 2:04 and change
it on another device at 2:08, and the first goes through at 2:15, it should revert the change." Settings already did
([A change sent again runs once and never undoes a newer one](2026-12-26-1400-a-change-sent-again-runs-once-and-never-undoes-a-newer-one.md)).
Taps on tasks didn't: a Done waiting on a phone with no signal closed a task again that had been closed and reopened on
the Mac meanwhile, since the task was back in the lane and phase the tap was drawn from. Extends that decision, and rule C
of [Owner actions follow state, gone pushes close, stale taps are refused](2026-11-15-0800-owner-actions-follow-state-gone-pushes-close-stale-taps-refused.md).

## Decision

- **A tap names what it sets,** the task's key and the part, in `x-kickflip-setting` (`board/public/app-outbox.js`
  `settingOf`). The parts are its state (Done or not, its Start and its block), its bump, its bell, Force run, and each
  tag, reviewer, link and blocker. An archived tag is the board's own.
- **One older than the last change of that part changes nothing.** It leaves the page quietly, and the answer carries the
  board as it is, which the page draws.
- **What the owner wrote always arrives.** A message or an answer sets nothing, so it is never dropped, and the words and
  files sent with a dropped tap are recorded as a message.
- **A command, an agent or the board changing a part records its time.** `editItem` compares the task before and after each
  edit (`board/task-parts.mjs`), so no command does it itself. A command that names a tag, a reviewer, a link to take off
  or a block records it though nothing moved, since the page's older tap may not have arrived.
- **Moves between open lanes, and phases, record nothing.** The settle pass makes them as work goes on, often as the
  result of the owner's last tap, so the next tap made offline with it would have been dropped without a word. A tap the
  task has moved past, such as a second Start, is still refused with why, by the version it carries.
- **A block the board ends as its time comes records nothing.** Nobody chose anything newer, so a Done tapped before then
  still closes the task (`board/edit-item.mjs` `tidyItem`). A block set or lifted by the owner, a command or an agent is
  a newer change, and so is a condition the orchestrator clears once it is met.
- **An X goes by when it was tapped.** One older than the last change of the part undoes nothing.
- **Two taps of one part run one after the other,** the check of the time and the change being one step.
- **A page stamps a tap past the latest time a server told it of,** as for settings, by one clock for both
  (`board/public/app-sends.js` `madeNow`). A removed chip whose page was closed before it went counts as made when its
  time to undo ran out, not when the page next opened.

## Consequences

- Times are kept for 30 days in the board's `data/page-changes.json`, beside the settings'. A tap that waited longer than
  that meets no newer time.
- State is one part, so a Block made before a newer Done and Reopen is dropped too, and so is a Done made before the
  owner, a command or an agent set or lifted a block.
- A command that changes the part between a tap's check and its write is ordered by its time only for the taps after it.

## Considered

- **Refusing the old tap with a reason,** as a stale version is. The owner already made the newer change, so there is
  nothing for them to do about it.
- **A time kept on the task itself.** It has no place for a tag taken off, and a bump is an event and not a field.
- **Every lane move as a change of state.** It dropped the second of two taps made offline together.
