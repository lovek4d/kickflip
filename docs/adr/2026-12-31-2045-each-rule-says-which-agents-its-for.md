# Each rule says which agents it's for

Status: accepted (owner, lovek4d/kickflip#2301). Amends:

- [Rules live on Settings, at hub and board level](2026-10-29-1639-rules-live-on-settings-at-hub-and-board-level.md): a rule can be for some of a board's agents, its `at` stays when it was added, and the `rules` event holds the orchestrator's changes alone.
- [Edits save when focus leaves them](2026-11-16-2000-edits-save-when-focus-leaves-them.md): leaving the add box no longer adds the rule.

## Context

Every agent on a board was given all of its rules, and most were for the orchestrator alone. The owner, 2026-12-31: "Per agent rules would make sense, and we can build a richer rules ux".

## Decision

- **A rule's `for` lists who is told it,** out of `orchestrator`, `builders` and `planners`. Builders includes their helpers, and Planners every kind of agent that plans, readers and `/name` runs included. None or all of them is everyone, stored as no `for`, so a rule from before is for everyone. It is picked, never read out of the rule's words.
- **One filter decides,** `rulesFor` in `hub/rules.mjs`: for the standing words, each agent's brief, the `rules` event and a task's first-PR wait. Landers and rebase runs are given no rules.
- **The `rules` event says what changed for the orchestrator,** and isn't sent when nothing did, so a builders' rule wakes nobody. A rule moved to the orchestrator reads as added, and one moved off it as removed.
- **A rule that limits what agents may do stays with everyone it binds** unless the owner says otherwise. `rules edit --for` prints who is no longer told.
- **`at` is when a rule was added and `edited` when it was last reworded.** A move is no rewording.
- **The Rules screen is a group for each agent,** after one for Everyone, newest rule first. A rule for two agents is a card in both groups and one stored rule, so a change on either card changes both.
- **Move changes who a rule is for at the tap,** and its open picker goes along with the card. A refused move goes back and says why on the rule.
- **The add box is above the groups, and adds on Add or Enter alone.** A phone closes its keyboard before the agents are picked. The pick is part of the add box's draft.
- **Board Settings shows the hub's rules in the same groups,** marked "Every board" and read-only, with a link to Hub settings, as a change there reaches every board.
- **The saved line says when agents hear it:** the orchestrator now, others as they start. A running agent keeps the rules it started with.

## Considered

- **One list with a chip on each rule,** and **a column of ticks for each agent.** The owner picked the groups from a prototype of all three.
- **An audience for each kind of planner.** No rule needs one yet.
