# A verified build with nothing to land waits for your Done

A build whose branch had no commits handed back its judgment calls. `builder verified` refused the land with nothing to land and, since [research is a Todo phase its planner reports in](2026-12-05-0236-research-is-a-todo-phase-its-planner-reports-in.md), resumed no builder; nothing else moved the task either. It stayed In Progress reading checking, its calls wait came back, and the orchestrator verified it again with no Done for the owner to tap.

## Decision

- **A finish of a verified build with nothing to land is no refusal.** Its builders close, ending the hand-back, its worktree and branch stay, and the card moves to In Review waiting on the owner's Done, with a thread line saying nothing was landed (`finish.mjs` `waitUnlanded`). It holds for every finish of a verified build: `builder verified`, a lander's `builder done`, `land` and a Merge tap, on a local board and on one that opens PRs.
- **An unverified build is still refused**, so a builder that forgot to commit hears it and stays on.
- **The wait is a stored fact**, the item's `nothing_landed_at`. The board reads it as it reads a card the orchestrator answered: In Review on the owner's Done, or on the orchestrator while the owner's reply is unanswered. Unlike a reopened card it hasn't finished, so the tasks blocked by it wait for the Done. A close or a build's next start ends it.
- **Done closes it as any card**, and its worktree goes then.

## Consequences

- The research ADR's "`builder verified` reports it" is replaced: it moves the card on.
- A branch that someone put on the base by hand reads as nothing to land too, and waits on the same Done.
