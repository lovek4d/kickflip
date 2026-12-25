# An agent names the owner's message by its event id

Status: accepted, 2026-12-20 (#1778). Amended by [The board stores who let a task
start](2026-12-25-0306-the-board-stores-who-let-a-task-start.md): `item implement` takes no `--quote`.

Carries out [Workflow logic reads stored fields, never free text](2026-12-15-1538-workflow-logic-reads-stored-fields-never-free-text.md)
for who wrote or approved something. Amends
[Only the owner or Auto-build starts a card run](2026-11-02-1806-only-the-owner-or-auto-build-starts-a-card-run.md),
[The owner's build words stage a task](2026-12-12-0219-the-owners-build-words-stage-a-task.md),
[Auto implement stages any task the orchestrator judges ready](2026-12-14-1010-auto-implement-stages-any-task-the-orchestrator-judges-ready.md),
[The board records what it knows, and commands make the rule calls](2026-11-03-0003-the-board-records-what-it-knows-and-commands-make-the-rule-calls.md)
and [A board post to the outside is a template](2026-12-08-2345-a-board-post-to-the-outside-is-a-template.md).

Amended by [with Auto start off, only the owner's tap starts a task](2026-12-25-0630-with-auto-start-off-only-the-owners-tap-starts-a-task.md): `item implement` takes no message.

## Context

Some commands go ahead only on the owner's word: a task's run, a merge past manual steps, a task staged without the tap.
The agent passed the words, and the command looked for them in the text of every owner message. "Yes" or "build it"
matched any message that held it, so an agent could go ahead on words the owner wrote about something else, and nothing
stored which message it went on. `pr rereview` told whether an approver had been asked by comparing the sentence it was
about to write with the sentences in the thread, so a reworded line would have asked them again.

## Decision

**The agent names the message; the board reads who wrote it and what it says from the message's event**
(`board/owner-words.mjs`).

| Command | Flag | What the message must be |
| --- | --- | --- |
| `build` | `--asked <event id>` | an owner message on this board |
| `merge` | `--confirmed <event id>` | an owner message on this board |
| `item implement` | `--quote <event id>`, in place of `--note "<words>"` | an owner message on that task, after their newest Cancel |
| `builder resume` | `--quote <event id>`, as before | an owner message on that task |

- **An owner message is told by its stored fields.** It is an ask, a thread message or an answer's note whose event names
  no other writer: not the orchestrator (`who`), a builder or schedule (`asked`), a session's handoff (`routed`) or
  another person writing from Slack or GitHub (`by`).
- **The id is in the thread.** `item thread` prints it after "love". An edited ask's id gives its newest words, and so
  does its edit's own id.
- **The words shown are the owner's own.** The board writes them from the event as a status line ("Running on your
  words", "Manual steps done on your words", "Implement on your words"), cut to the line's length, never the agent's copy
  of them. Whether the words ask for the thing is still the agent's judgment.
- **An ask to look again is stored on its line.** The `rereview-asked` line holds `rereview`: the PR's repo and number,
  who was asked and the head they were asked at. `pr rereview` skips a PR by that field.
- **Old lines are filled in once.** The `rereview-asks` migration reads each `rereview-asked` line written before the field
  and stores what it says, its head the short sha the line showed. Nothing reads the sentence after that.

## Considered

- **Requiring the message to be on the task for `--asked` and `--confirmed` too.** The owner asks for a run or confirms a
  step from another task's thread, so the message may be anywhere on the board, and the line on the task shows which words
  it went on.
- **Passing the words as well as the id.** The board has the message, so the agent's copy could only disagree with it.
