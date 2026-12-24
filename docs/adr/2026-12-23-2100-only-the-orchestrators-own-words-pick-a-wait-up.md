# Only the orchestrator's own words pick a wait up

#1927. A wait counted as picked up once any line written as `claude` followed it, and the board, the hub and every agent write as `claude` too ([each thread line names who acted](2026-12-07-2300-each-thread-line-names-who-acted.md)). A builder went silent, its land wrote "Not landed: the task was sent back while its build landed", and the `stale` wait opened already picked up: it woke nobody until the hourly reminder.

## Decision

`board/orchestrator-words.mjs` reads whose a line is, by its stored `actor`. A line older than the field reads as before.

- **A wait is picked up, or ended by a later write, only by the orchestrator's own writing**: its line, not a status line a command wrote (`kind: 'hub'`) nor one naming another task. `wroteLast` leaves out the same lines ([a turn never ends on a task left owing nobody](2026-12-23-0905-a-turn-never-ends-on-a-task-left-owing-nobody.md)).
- **The owner's words are answered only by the orchestrator**: a message's answered state, the reply wait and the card's pickup. Its status lines still answer, since an action that answers the owner leaves one. A builder's judgment calls, an agent's lines and the board's don't.

## Considered

- **Leaving the answered state as it was.** A board or builder line would still end the owner's reply wait, which drops their words rather than only delaying a wake.
- **Counting the orchestrator's command status lines as a pickup.** They record that a command ran, not that the orchestrator read the card.

**Amended 2026-12-23 (lovek4d/kickflip#1950):** the orchestrator's status lines no longer answer a typed message or a new ask: its record says whether the command that wrote the line did ([each message keeps one stored state until it is answered](2026-12-23-2345-each-message-keeps-one-stored-state-until-it-is-answered.md)).
