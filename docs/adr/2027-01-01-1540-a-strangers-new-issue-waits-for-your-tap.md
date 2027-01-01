# A stranger's new issue waits for your tap

## Context

On a board whose Pull in issues is All, the hub files each open issue as a task and wakes the orchestrator to sort it, whoever opened it. The issue's words then sit in the task's notes, which later agents read. On a public repo anyone can open issues, as often as they like.

## Decision

- An issue is an outsider's when `fromOutside` says so of its `authorAssociation`, unless its author is the board's own GitHub account or it is assigned to the owner, which only someone with access can do.
- It is still filed, with `outsider_wait {by, url}` on the task and a thread line naming who opened it, from outside the repo. Its notes say the words quoted are a stranger's.
- While the mark is there the task owes the orchestrator nothing: no `issue-pulled` event and no wait. It is left out of the overnight triage's look at Todo and of the like tasks agents are shown. The board reads it as waiting on the owner, with Start.
- The owner's message, their Start or Ready, or their request for a grill, prototype, visual or skill clears the mark and sends the `issue-pulled` event the pull left out (`board/outsider.mjs`). Their comment on the GitHub issue does the same. Anyone else's comment meanwhile is a thread line that wakes no one.
- Done, Block and the task's other taps leave the mark. Its issue closing on GitHub still closes it.

## Not covered

Issues already filed are left as they are. Linear is unchanged, as its projects are private. Assigning a waiting task's issue to yourself later does not hand it over. The task's title stays visible to an agent that reads the whole board.
