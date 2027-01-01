# Only a cancel ends a task's Start

lovek4d/kickflip#2304. A question the orchestrator added to a ready task took its Start off, and so did a Grill, Prototype or Visual tap, each with no cancel said anywhere. The owner had to tap Start again on a task they had already let go. A Start also stopped the agents on its task without asking. The owner (12/31): "More simply, only user cancel or orchestrator intentionally cancelling could cancel a ready?" and "Agents get stopped by a stage/ready. Ready means no more agents. Start with running agents confirms it will stop the agents and stage the task. Running an agent will also confirm, and cancel the ready".

## Decision

- **Only a cancel ends a Start** (`go-ahead.mjs` `cancelStart`). There are three: the owner's Cancel, a request for an agent they confirmed, and the orchestrator's `item set --phase discussing --text "<why>"`, whose thread line reads "Cancelled Start · <why>". A task moved between phases keeps its Start (`moveTodo`). One reopened unbuilt, or offered Done, owes its Start again.
- **A staged or ready task has no planner**, running, waiting to launch or being briefed. A Start stops every one, a skill's run included, by the board's one stop (`stop.mjs` `stopPlanners`), before its task is staged. What they wrote stays in the notes. `item brief` stays refused there.
- **Both taps confirm.** A Start with agents on its task lists them, and the list follows them while the question is open: one that ends leaves it, and with none left the button only starts. A Grill, Prototype, Visual or `/name` on a staged or ready task says that it cancels the Start. A Reply never asks, and a Start with no agents asks what it did before.
- **The board decides as the tap arrives** (`start-asks.mjs` `askedFirst`). The page sends `confirmed`. A tap without it that would stop an agent or cancel a Start is refused and changes nothing, with the reason on the task, so a page that drew the task before its agent started can't stop one unasked. A confirmed request on a task that began building meanwhile is refused too, and its Start stands.
- **A question stages a ready task again**, its Start kept. Nothing builds and the staging check doesn't open until no question is open. The check is then owed from the last answer, and the task goes ready with no second Start.
- **A confirmed Start leaves open questions open**, and they hold the staged task. A Start that asked nothing skips them as before.
- **A question runs while only the owner's Start is unseen** (`refuse-unseen.mjs`), since it leaves the Start as it is. The orchestrator's own cancel is still refused once.
- **Auto start never stops an agent**: `item implement` refuses a task with one on it. The owner's cancel, a confirmed request included, holds against the switch; the orchestrator's own doesn't. `!kf start` from Linear can't confirm, so it is refused while an agent is on the task and says to start it on the board.

## Considered

- **Asking on the page alone.** A page's copy can be older than the agent that just started, and a tap made offline arrives later still.
- **Starting by itself once the last agent ends.** The owner answered a question about stopping agents, not about starting later.

## Supersedes

- In part [A message never moves a staged or ready task](2026-12-24-1410-a-message-never-moves-a-staged-or-ready-task.md): a request or a question no longer drops the mark by itself. A message still moves nothing.
- In part [A Start the orchestrator hasn't seen holds its task staged](2026-12-30-2122-a-start-the-orchestrator-hasnt-seen-holds-its-task-staged.md) and [One check stops the orchestrator acting over what the owner did unseen](2026-12-31-1035-one-check-stops-the-orchestrator-acting-over-what-the-owner-did-unseen.md): an unseen Start refuses no question, and a move out of staging writes "Cancelled Start" in place of "Marked as discussing".
- In part [An Implement tap stops the card's planners and stages it](2026-11-15-0110-an-implement-tap-stops-the-card-s-planners-and-stages-it.md): it asks first, and stops them as any stop does.
