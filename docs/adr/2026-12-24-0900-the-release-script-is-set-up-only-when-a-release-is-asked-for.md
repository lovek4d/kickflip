# The release script is set up only when a release is asked for

The owner said they don't really want the release script, and picked: only when you ask for a release. Few boards ship with one, so a board without one hears nothing about it.

This amends [Board Settings edits a board's kickflip-held scripts](2026-11-17-2330-board-settings-edits-a-boards-kickflip-held-scripts.md) and [onboarding files a task per script missing from both homes](2026-12-04-2345-onboarding-files-a-task-per-script-missing-from-both-homes.md).

- **A board with no release script, in the repo or in kickflip,** has no `release` box in Board Settings' Scripts and no Run release script switch, and gets no release script task, when it is made or when a land drops the script.
- **A board with one** keeps its box, the switch and the release's state.
- **The switch left on** by a script that has since gone stays listed, with the reason, so the owner can turn off the rule it still writes.
- **The first release** on a board without one: the orchestrator offers a task that writes the script, which the release waits for (SKILL.md). Land still refuses a release task with no script, and says to offer it.
- **The contract** the setup task carried (check, ship, status) is in `script set --help`, which whoever writes the script reads.
- `script set release`, `script show release` and `settings set release-status` are unchanged.

Considered:
- Removing the release script: rejected, since it is how this repo and powerlifter-ios ship.
- Reading the owner's words for a release ask in code: rejected, as workflow logic reads stored fields ([Workflow logic reads stored fields, never free text](2026-12-15-1538-workflow-logic-reads-stored-fields-never-free-text.md)). The orchestrator judges it.
