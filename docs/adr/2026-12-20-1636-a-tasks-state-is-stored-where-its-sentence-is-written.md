# A task's state is stored where its sentence is written

Status: accepted, 2026-12-20 (#1773)

Carries out [Workflow logic reads stored fields, never free text](2026-12-15-1538-workflow-logic-reads-stored-fields-never-free-text.md)
for the places that broke it. Amends
[A check excused on a head starts no fix run](2026-12-10-1037-a-check-excused-on-a-head-starts-no-fix-run.md): the
excused checks are the call's own field.

## Context

The board wrote a sentence for people and later read it back to decide what to do: a judgment call's "Question:", a
finding's "Filed as T-2.", a title's `ask(`. A changed word would have changed what the board did, and a person's words
that happened to match counted as the board's.

## Decision

The command that writes the sentence also stores what it means, and the logic reads that field. The sentence stays, for
reading only.

| What | Stored as | Written by |
| --- | --- | --- |
| A judgment call that is a question, or says failing checks aren't the change's | the call's `kind` (`question`, `not-caused`) and `checks` | `builder call --kind … --check …`; a deferred builder ask |
| The line a triage's fold writes in the thread | the line's `triaged` | `item triage --fold-into` |
| How a question was resolved: by Send, or skipped by an Implement tap | the question's `resolved_as` (`sent`, `implement`) | the resolve |
| The task a review's finding was filed as | the question's `filed`, a task's key | `arch file` |
| Which onboarding task a task is | the task's and its ask's `onboarding` | the onboarding cards and the refiled scripts |
| A title's Conventional type, or `ask` | the task's `type` | each command that takes `--title` |
| Which `builder start` opened a run record | the record's `start_id`, which the start prints | `builder start` |

- **`--check` takes only a failing check of the task's fix run**, so an excused check is always one the board knows.
- **A finding is skipped by its option's id, `skip`**, never its label.
- **A title's shape is still checked as `--title` is taken.** That is reading a command's input, as any flag is read. No
  later step reads the title.
- **The SubagentStop hook closes a record when its own agent was given the record's `start_id`** by a tool call it made
  before the record started. A subagent's shell carries nothing that tells it from its parent's, so the board can't store
  which agent ran a start. An id is compared whole, so no command's words are read. An id the agent only read later, from
  the record's file, closes nothing.
- **One migration fills the fields** (`stored-state-migration.mjs`) on tasks, run records, questions, threads and the
  Done archive. It is the only code that still reads the old sentences, and it fills a field only where it is missing.

## Consequences

- A builder still working from a brief written before this records its questions without a kind, so its hand-back asks for
  its calls to be verified rather than its questions answered. A record open as the board upgrades has no `start_id`, so
  the hook leaves it open. Both last until those builders end.
- The hook leaves open a record whose start printed to a file or to nothing, and one off the boards (`--dir`).

## Considered

- **The hook parses the shell commands in the transcript**, as it did. It is the reading of free text this removes, and
  each new way to spell a command needed a new case.
- **Left as they are**: a command's own argument checks, and comparing a whole line with the last one to keep from writing
  it twice. Neither reads what the words mean. The comparing has since moved to stored fields
  ([The page and the board compare stored fields, never drawn words](2026-12-21-0125-the-page-and-the-board-compare-stored-fields-never-drawn-words.md)).
