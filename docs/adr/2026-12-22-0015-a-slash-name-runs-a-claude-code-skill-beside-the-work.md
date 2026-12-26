# A /name runs a Claude Code skill beside the work

Amended by [a skill runs as a reader, and a report that fits a message shows in the thread](2026-12-25-0830-a-skill-runs-as-a-reader-and-a-report-that-fits-a-message-shows-in-the-thread.md): the run is a reader that names the skill, not a kind of its own; it posts a report, not an answer; its end waits on the orchestrator; and its rows read "Skill running · /name (2m)". Those rows are amended by [a task's live status says what each agent is doing in one phrase](2026-12-26-0830-a-tasks-live-status-says-what-each-agent-is-doing-in-one-phrase.md).

Supersedes [a slash word is its button's intent from every source](2026-12-09-0336-a-slash-word-is-its-buttons-intent-from-every-source.md).

A message box read /grill, /prototype, /visual, /review and /research as five words of the board's own, each doing what a button beside it did, and the board's intake read the same words out of Slack messages, handoffs and CLI asks. In Claude Code "/" runs a skill, and the owner has skills worth running on a task. The owner (12/21): "/" in the message box runs a Claude Code skill, as its own agent on that task, which reads and answers and never changes code; the board's own slash words go, and their buttons and keys stay.

## Decision

- **The words go.** Nothing reads a request out of an ask's or a message's words, on the page or at intake. A request comes from a button, or from `--request` on a command. /grill with no skill of that name is refused as any unknown name is.
- **Research has a button**, after Review in the request row, on Alt+S (⌥S on a Mac), in the reply box, the New task box and on a question. A question asked for research resolves on the tap, as one asked for a visual or a review does.
- **/name runs a skill only at the start** of the owner's message in a task's thread, or of a New task's words. A name is letters, digits, "-", "_" and a plugin's ":", up to a space, so a path such as /tmp/out.log is text, and so is /name later in the words.
- **The page parses, the board acts on a field.** The box checks the name against the board's list and sends it as `skill`, the words after it as `text`: a `skill-run` event on a task, or an `ask` with `skill`. The server acts on the field alone and refuses it (401) from any request without the owner's sign-in, so Slack, GitHub, Linear, a handoff and the CLI can't run one; /name in their words stays text.
- **The list is what Claude says it has.** A Claude run's first log event names its skills. The board keeps the names from each run it launches in `data/skills.json`, and when it holds none, starts one short run, reads that event and stops it. Kickflip's own skills are left out, since they drive the board. A skill marked `disable-model-invocation` is in the list and runs, since the owner's words call it. An unknown name is refused in the box with the words kept.
- **The run is its own kind, `skill`, in the family that runs beside a build** (visual, reviewer): launched from an entry on the task's `briefs` that carries the skill's name, one at a time on a task, taking no build slot and moving no lane or phase. Its record keeps the name. It works in the task's worktree when it has one, else in the board's repo.
- **The prompt is what the owner typed**, `/name <words>`, since Claude Code runs a skill only from the prompt's start. The board's instructions (where to answer, how to ask, the notes, the files) go in `--append-system-prompt`. Edit, Write and NotebookEdit are denied at launch with `--disallowedTools`.
- **It answers in the thread** with `answer post`, under its own name, and asks the owner with `question add`. One that ends with neither writes "/name ended without an answer" in the thread. Neither the message nor the finished run waits on the orchestrator.
- **While it runs** the task and its thread read "Running /name (2m)". `agent stop` stops it, and leaves a build beside it alone ([every agent is a row in one table, and one command stops any of them](2026-12-25-0045-every-agent-is-a-row-in-one-table-and-one-command-stops-any-of-them.md)). A Start ends the task's planners and leaves a skill running, since it plans nothing.

## Consequences

- /grill, /prototype, /visual, /review and /research in a Slack message, a handoff or a CLI ask are words now. A caller that wants one passes `--request`.
- The Hub page's New task refuses /name: its board is picked after it is sent, and each board has its own list.
- Denying the edit tools doesn't stop a skill's shell commands from writing; the instructions tell it not to. A skill meant to change code belongs in a build, by Start.
- Suggesting names as the owner types: [typing / and a letter lists the skills, best match next to the box](2026-12-24-0150-typing-a-slash-and-a-letter-lists-the-skills.md).
