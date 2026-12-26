# A planner past Todo runs beside the build

Amended by [every agent resumes where it stopped](2026-12-26-0019-every-agent-resumes-where-it-stopped.md): the Unblock resumes the runs a Block stopped, in their own sessions, and puts no brief back.

A grill, prototype or research run was Todo's alone. The owner's typed /grill on an In Progress task was recorded and owed the orchestrator a brief ([a requested brief is owed in every lane](2026-11-16-1900-a-requested-brief-is-owed-in-every-lane.md)), but the brief was refused, and one written by another way never launched. The owner asked for all of them on any open task, by typed word or by request.

Past Todo, such a run goes beside the task's work, on its own record named `<kind>-<its brief's time in ms>`, as a visual or a reviewer does. It moves no lane or phase, and it doesn't stop, hold or replace the builder. Its questions and findings go to the task's thread, and the orchestrator passes what changes the build to the builder with `builder resume`. One of a kind runs on a task at a time. In Todo nothing changes: the planner is the task's work, on the main record, and moves its phase, and a staged or ready task takes no brief.

The kind no longer says whether a run is beside the work, since a grill can be either. The record says so with `beside: true`, written at the launch, so a run keeps its place when its task changes lane under it.

What reads a task's build now skips every run beside it, a visual's and a reviewer's included:

- A hand-back leaves them running, and the task's finish closes them.
- An open one doesn't refuse the build's finish, hold its land or a rebase, or stand in for the Next a task without a build owes.
- A Block stops them with the build, and the Unblock puts their briefs back on the task, for the board to launch them beside the build again.

Nothing runs on a Done task, so a request there is refused with words saying so, and the task takes one again once it is reopened. The thread's Grill, Prototype and Review buttons stay as they were.

## Considered and rejected

- **The planner takes the main record past Todo too.** The build's own record is there, so the planner would have to wait for the builder or replace it.
- **Moving the task back to Todo for the run.** It would stop the build for a question that may not change it.
