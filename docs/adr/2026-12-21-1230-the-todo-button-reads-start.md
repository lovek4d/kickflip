# The Todo button reads Start, and what follows is working

Status: accepted, 2026-12-21 (#1803); its checks on an agent's words go, by [Checks that refuse a message for its words are dropped or narrowed](2026-12-31-2203-checks-that-refuse-a-message-for-its-words-are-dropped-or-narrowed.md)

Amends [a Todo card's button reads Implement, and Build and Serve only mean the package](2026-11-03-1549-a-todo-cards-button-reads-implement.md):
its split stands, so Build, Serve and Install still mean only a package, but its words for work on a task change.

The owner: "i was wondering if implement is even the right wording for the button in todo anyway, lets start moving
away from it". Asked for the word, they picked Start.

## Decision

| Where | Was | Reads |
| --- | --- | --- |
| The Todo task's button, its confirm, the New task box's second send, a message's footer, the lines, briefs and help | Implement | Start |
| A board's sidebar row while an agent builds | implementing | working |
| A task's agent in the thread, the settings and the dialogs | implementer | agent |
| The refusal line | Couldn't start implementing | Couldn't start |
| The Autonomous switch | Auto implement | Auto start |
| What a Cancel writes | Cancelled Implement | Cancelled Start |
| The slot a task In Progress takes | implementer slot | task slot |

- **A board's row says working for its orchestrator and its agents alike.** The orchestrator's word doesn't change.
- **Code names stay**: `buildable`, the `building` status, `item implement`, `--implement`, `auto_implement`, a
  question option's id `implement` and the files named for them. Stored data and commands don't move, so nothing
  migrates. A thread line written before this keeps the words it was written with.
- **The checks on an agent's words take both.** "tap Start" and "tap Implement" each need `--implement`, so an agent
  whose session began before the rename is still held to the flag.
- **A question option is refused when its whole label is Start**, or begins with Implement. "Start over" or "Start with
  the API" is a real answer to a real question.

## Considered

- **Renaming the code too.** The commands are in briefs, skills and memories, and the keys in every board's stored data;
  the owner's words are about what the board says.
- **thinking for the orchestrator's row**, so an agent's working could stand beside it. The owner chose one word,
  working, whenever Claude or any agent is busy.
