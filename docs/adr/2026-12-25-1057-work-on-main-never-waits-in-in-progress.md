# Work on main never waits in In Progress

Amended by [every close goes through one place, which stores why](2026-12-25-2330-every-close-goes-through-one-place-which-stores-why.md): a task whose every PR closed unmerged waits In Review for the owner's Done, and reopens once closed.

A task whose work is on main reads In Progress only while a builder is changing it again, or while origin still lacks the commit, which the card says in red. Otherwise it is In Review while the owner owes something, or waits there on the orchestrator, else Done.

- A reopened task with nothing running whose PRs have all merged or closed reads In Review, whether or not a builder ran since the reopening. A PR closed unmerged counts like a merged one: the earlier one landed, so the task's work is on main and nothing of the board's will change it. A task whose every PR closed unmerged never landed and doesn't reopen.
- A land refuses over an open question before main moves, as well as when it closes the task. The build goes back to waiting with its next launch a first one, no builder is resumed and no failure line is written. The land pass leaves it while the question is open, and lands it once answered, without testing again if main hasn't moved.
- The board restarts no builder on a reopened task, so its unowned wait is the orchestrator's and names `builder resume`.

This extends [In Progress means a builder runs](2026-11-09-1804-in-progress-means-a-builder-runs.md).
