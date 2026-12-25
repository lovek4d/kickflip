# Auto implement stages any task the orchestrator judges ready

Amended by [An agent names the owner's message by its event id](2026-12-20-2140-an-agent-names-the-owners-message-by-its-event-id.md):
`--quote <event id>` takes the place of `--note`. Amended by [The board stores who let a task
start](2026-12-25-0306-the-board-stores-who-let-a-task-start.md): the command takes no quote, and after a Cancel only the
owner's own Start stages the task.

Amended by [with Auto start off, only the owner's tap starts a task](2026-12-25-0630-with-auto-start-off-only-the-owners-tap-starts-a-task.md): `--quote` is gone, and with the switch off `item implement` refuses.

Status: accepted. Amends [Implement is only the card's tap](2026-11-18-0100-implement-is-only-the-cards-tap.md) and
[The owner's build words stage a task](2026-12-12-0219-the-owners-build-words-stage-a-task.md).

The owner, deciding the Autonomous switches: with Implement off, the orchestrator stages a task only on their plain
build words and on staged splits; with it on, any task it judges ready.

## Decision

- **The switch.** "Auto implement" (`auto_implement`, action `implement` in
  [the permissions seam](2026-12-12-1107-the-autonomous-switches-are-one-permissions-seam.md)), off by default, a hub
  default with a board override. Only the owner's tap on a settings page changes it. Turning it on or off reaches the
  board's session as any setting does (`setting auto-implement on`).
- **The command.** `item implement <key>` with no `--note` stages a Todo task through the same `stageImplement` as the
  owner's tap, while `allowed(site, 'implement')`. With `--note` it is as before, switch or no switch.
- **It is named and audited.** The thread reads "Implement by Auto implement: …" above "Marked as staged", and an
  `implement-override` record on the task, its inputs `{switch: "implement"}`.
- **What stays the owner's.** It is refused on a task with an open question, since staging skips the question, and on
  one whose Implement the owner cancelled, until they write on it again. A blocked task stages and keeps its block.
