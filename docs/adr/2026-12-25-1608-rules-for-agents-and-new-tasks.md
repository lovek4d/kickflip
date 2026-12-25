# Rules for agents and new tasks

These rules were written only in the glossary. Each was checked against the code and moved here as [a glossary entry says what the word means, and its rules are in decisions](2026-12-25-1600-a-glossary-entry-says-what-the-word-means.md) says, under the word it is about.

### Builder

- Each builder on a task has one record of its own, named by `--agent <name>`. The task's own build is `main`, the name a command takes when none is given.
- A record whose kind is `opus` or `sonnet`, as older ones were written, reads as kind `claude` with that model.
- What the owner reads names an agent by its model and not by its label: "Claude Opus agent", "Claude Sonnet agent", "Codex agent". A label's "builder" or "implementer" reads "agent" there. A planner with a model is named by its kind, as in "Claude Opus grill".
- `builder progress` needs `--site`, since its line goes to the task's thread.
- A builder can give a finish time with `--eta` on `builder start` or `builder progress`, and drop it with `builder progress --clear-eta`. While the agent runs, the task shows it as a line of its own, "ETA about 4:30 pm", with the day before the time when that isn't today. With several agents it is the latest of their times.

### Dispatched record

- `dispatched` is `tap` when the owner's Start opened the record, `hub` when the board server did (a pulled build, a restart, a rebase or fix run, a planner or a helper) and `session` when the orchestrator ran `builder start --dispatch`.
- The task's live status reads "starting" from then until the build's first status log line. A planner's reads its own word, such as "grilling".
- On a Todo task that doesn't read ready, `builder start` refuses, whatever its kind, agent or dispatch. Only the owner's Start tap, a planner, a reader, a skill run, a lander and a read-only helper pass.
- `builder start --agent <other name>` refuses while the main record is open and not taken up, whether the tap or the board server opened it. A helper, and an agent that runs beside the task's work, start all the same.

### Worktree

- `hub/board-repo.mjs` `boardRepo` says which repo folder and base branch a board's worktrees are made from.

### New task

- Folding a New task into another works within one board. Work goes to another board by a move or a handoff.

### Triaging

- A task arrives Triaging when its ask was filed by another board's orchestrator, a Claude session, a schedule, the nightly suite, the overnight triage, the board's onboarding, a land that found main broken, or a task's builder or planner. `board/ask-from.mjs` `fromPerson` decides it.

### Status log

- The task's own build writes its progress in the thread as "Building: <detail>", its phase first. Any other agent's line opens with who it is, a helper by its name and the rest by model, as in "Codex building: <detail>", and a planner's with its own word, as in "Grilling: <detail>" (`statusToThread` in `board/run-lines.mjs`). A line that repeats the last one is not written.

### Live status

- The line shows the first of these that holds: a busy Mac pausing the task's work, a planner's brief the orchestrator still owes, the task's unfinished land, a wait on the orchestrator (only while no agent runs), the running agent's progress, a refused start, a stopped land, the orchestrator's thinking… or working…, and else the task's Next.
- An agent's progress is the newest status log line of a run that is still going, its phase first: "Building · fix for the scroll jump". A finished run's last line no longer counts, and a build's lines win over a planner's.
- A reader or a skill running beside the task's work has a line of its own under the live status.
