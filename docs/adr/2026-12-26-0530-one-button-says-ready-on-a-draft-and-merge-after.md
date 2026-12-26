# One button says Ready on a draft, and Merge after

lovek4d/kickflip#2110. Amends [auto-merge is a board setting, off by default, and the owner merges from the card](2026-10-29-1752-auto-merge-is-a-board-setting-off-by-default.md) and [a block past Todo bumps a build and holds a land](2026-11-06-0102-a-block-past-todo-bumps-a-build-and-holds-a-land.md), on when Merge shows and how it looks while it can't be tapped.

## Context

Merge showed only once a pull request could merge. A draft had no button: the owner opened GitHub to mark it ready, though the hub could already do that for a board that lands with Ready PR. The owner: "Need a blue “Ready” button in place of “Merge” while a pr is in draft. Same button, different bool states: hasPr: show it, prReady: ready or merge". Later: "Merge should always be orange even disabled."

## Decision

- **A task with an open pull request has one button.** It says Ready, in blue, while any of its pull requests is a draft, and Merge once none is. It has nothing to do with a Todo task's ready phase.
- **Merge is orange in every state.** One that waits or runs has a paler fill of the same orange, with its label at full strength.
- **A Merge that can't happen yet says why**, in its tooltip and on a tap, since a phone has no tooltip: "Waiting for a review and 2 checks", "A check failed: typecheck", "Has conflicts with main". The words and the refusals the orchestrator reads come from one list of blockers (`board/merge-wait.mjs`), each mapped by its field. A merge state that only repeats another reason is left out.
- **A Ready tap marks every draft ready, with no confirm**, since GitHub can turn one back into a draft. A red or running CI doesn't stop it. A block does, as it holds every step of a pull request.
- **The tap is answered first, then GitHub is asked** (`board/ready-tap.mjs`). The task stores `readying: {at, pid}` meanwhile, so every device shows the button disabled and a second tap starts nothing. The thread line is written once GitHub answers: "Marked ready", or "Not marked ready: why", which is also the task's red line while it is the newest one. The board server ends one whose process died.
- **A pull request the tap marked stores `ready_at`.** The board reads GitHub's state from the hub's last check, which can be minutes old, so it reads the pull request as out of draft while that check's `updatedAt` is older than `ready_at`. The hub's own record isn't touched: its next check sees the draft end, asks the reviewers and wakes the session, as after a tap on GitHub.
- **The orchestrator still marks none ready unasked.**

## Considered

- **Changing the hub's record of the pull request at the tap.** The next check would then see no change, so nobody would be asked for a review.
- **Answering the tap once GitHub has.** The page gives up on a tap after 15 seconds, and a slow GitHub would read "not sent" on a tap that worked.
- **Writing "Marked ready" at the tap**, as Merge writes "Merge requested". It would be false when GitHub refuses.
- **A standing line beside a waiting Merge.** It repeats the task's Next and moves the buttons.
