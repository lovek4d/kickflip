# Rules for requests, turns and merging

These rules were written only in the glossary. Each was checked against the code and moved here as [a glossary entry says what the word means, and its rules are in decisions](2026-12-25-1600-a-glossary-entry-says-what-the-word-means.md) says, under the word it is about.

### Brief

- Only the owner's request owes an agent's brief; moving, filing or sorting a task owes none ([a task's agents say who it is with, and no phase does](2026-12-30-1922-a-tasks-agents-say-who-it-is-with-and-no-phase-does.md)).

### Reader

- A reader that runs beside the task's work shows as a row of its own on the task, "reading… (2m)", under the task's own status line ([a task's live status says what each agent is doing in one phrase](2026-12-26-0830-a-tasks-live-status-says-what-each-agent-is-doing-in-one-phrase.md)).

### Action button

- Each kind of owner action has one button that clears it (`resolvedByOf` in `board/public/ui-enums.js`), orange while the task has that action:
  - open questions or a prototype pick: Open questions;
  - a draft's Ready, whatever its CI, or manual steps on an approved PR: Review on GitHub;
  - an approved PR's or a verified build's Merge: Merge;
  - a stalled task: its thread's Reply;
  - Start: Start;
  - the owner's Done: Done;
  - an offered script: Run, in the thread;
  - a recommended reply: Open message, among the task's links.
- The button names (`BUTTON`) and the action kinds (`ACTION_KIND`) are two frozen enums in `board/public/ui-enums.js`, which the page loads as a script and the board runs in a vm context (`board/page-enums.mjs`). Code compares against their members, never a bare string.

### Commit standard

- The type is one of feat, fix, refactor, docs, test, chore, perf, build, ci, style and revert. A "!" after the type or the scope marks a breaking change (`board/commit-message.mjs`).

### Test gate

- A land or a PR push that the gate ends because its task was closed, sent back or stopped says so in the task's thread: "Not landed: the task was <why> while its build landed", or "Not pushed: the task was <why> while its build was tested".
