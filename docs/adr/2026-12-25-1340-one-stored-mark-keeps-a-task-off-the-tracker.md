# One stored mark keeps a task off the tracker

Amends [Onboarding tasks never get a ticket or reach one](2026-12-25-0847-onboarding-tasks-never-get-a-ticket-or-reach-one.md), whose rules now read the mark rather than `onboarding`. A kickflip task filed after onboarding, on a board for another repo, still got a ticket in that repo's tracker. The owner, 2026-12-25: "any kickflip related tickets on a non kickflip board (where the ticket subject is chore(kickflip) for example) should not create a linear ticket". The same day lovek4d/kickflip#2086 asked for a way to say that any one task gets none.

- **The mark is stored, `no_ticket`.** A marked task gets no ticket, `--ticket` and `--new-ticket` are refused, nothing is mirrored, moved or commented on a ticket it already holds, no commit names it, and a split's part takes the mark. The title never decides it ([Workflow logic reads stored fields, never free text](2026-12-15-1538-workflow-logic-reads-stored-fields-never-free-text.md)).
- **Who sets it.** Onboarding, on every task it files; Add to repo's task, which until now kept its ticket; and the orchestrator, with `--no-ticket` on `item triage`, `item add` and `item set`. `--allow-ticket` takes it off, and the next ready makes a ticket.
- **When the orchestrator sets it.** On a board whose repo isn't kickflip's own, for a task about kickflip itself. On any other task, on any board, only on the owner's word.
- **Onboarding tasks filed before are marked by a migration**, Done and archived ones too, so a reopen leaves a ticket they hold alone.

`onboarding` still says which onboarding task a card is, and decides nothing about tickets.
