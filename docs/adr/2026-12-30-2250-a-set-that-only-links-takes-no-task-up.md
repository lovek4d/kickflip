# A set that only links takes no task up

Status: accepted (lovek4d/kickflip#2223). Amends [every card the orchestrator takes up is answered before it moves on](2026-12-21-0810-every-card-the-orchestrator-takes-up-is-answered-before-it-moves-on.md).

## Context

`item set --relate` took its task as the orchestrator's topic, so linking related tasks one after another was refused at the second link until the first task had a line or was let go. A link says two tasks are worth reading together, not that either is being worked on.

## Decision

An `item set` whose only flags are `--relate`, `--unrelate` and `--related` acts on no task. It takes none up, is not refused while another task is the topic, takes up and ends none of its task's messages, and leaves no acted-on stamp. A set with any other flag beside them, `--reply-on` among them, takes its task as before.

## Consequences

- A topic held stays as it was, and so does the lack of one.
- `item triage --relate` is unchanged: a triage sorts its task.
