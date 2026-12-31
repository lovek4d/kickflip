# Research and review are one reader agent

Amended by [a skill runs as a reader, and a report that fits a message shows in the thread](2026-12-25-0830-a-skill-runs-as-a-reader-and-a-report-that-fits-a-message-shows-in-the-thread.md): a report no longer than a thread message shows whole in the thread in place of its line, the owner's skill is a reader too, and the owner can stop a running reader. Then by [a task's agents say who it is with, and no phase does](2026-12-30-1922-a-tasks-agents-say-who-it-is-with-and-no-phase-does.md): Todo has no reading phase, and a reader is the task's work only on a task filed for one.

Supersedes in part [research is a Todo phase its planner reports in](2026-12-05-0236-research-is-a-todo-phase-its-planner-reports-in.md) (the phase's name, its agent and its report) and [/review in a thread launches a reviewer](2026-11-16-2300-review-in-a-thread-launches-a-reviewer.md) (the reviewer, its target and its findings message). Amends [every planner launches from the orchestrator's brief](2026-11-12-0600-every-planner-launches-from-the-orchestrators-brief.md) (what a brief may name), [a visual is an HTML page, and a written answer is a thread message](2026-12-21-0227-a-visual-is-an-html-page-and-a-written-answer-is-a-thread-message.md) (a reader's answer is its report) and [only Grill, Prototype and Visual are the owner's buttons](2026-12-22-1135-only-grill-prototype-and-visual-are-the-owners-buttons.md) (the orchestrator has one such agent, not two).

A research planner and a reviewer did the same work: each read what the orchestrator pointed it at, changed nothing and said what it found. They differed in how each was briefed, launched and answered, so the board kept two of everything, and their answers came as whole messages or finding lists in the owner's thread that the orchestrator then had to restate.

## Decision

- **One kind, `reader`.** `item brief <key> --kind reader` replaces `research` and `reviewer` in the command, the MCP tools and the help, and one `readerBrief` (`agent-briefs.mjs`) replaces their two.
- **The orchestrator's brief says the job**: a question to answer or faults to find in the plan or the diff, what the report should hold, and any skills to run. `--skills <a,b>` names them. The brief is refused when the board has no such skill, and the reader runs each with the Skill tool. With none named it reads without one. There is no `target`: with the task's worktree on disk the reader is given its path and base, and the brief says whether to read the diff.
- **`--model sonnet|opus`**, Opus when not given, is kept with the brief and used at the launch. The run's row names it.
- **The board still tells every reader** to change, commit and push nothing, to check each claim and say where a number comes from, and to ask no questions.
- **One markdown report.** `report post <key> --file <report.md>` keeps it with the run, in `data/run-notes/`, and writes one thread line, "<agent>'s report", that opens it in the board's sheet beside the run's Notes and Activity. Posting again replaces the report under the same line. Faults are a ranked section of the report, so `reviewer post` goes. A visual is added only where a finding reads better drawn.
- **The report is the orchestrator's to act on.** The ended run waits on it: fold what matters into the notes, answer in the thread in a few lines, fix or file each clear finding and ask the owner about the rest. A reader that ends with no report leaves the `planner-unasked` fault wherever it ran.
- **The phase decides what it is, never the kind.** On a Todo task in Reading the reader is the task's work, and its report takes the task back to discussing. Anywhere else, a Todo task in another phase included, it runs beside the work on its own record and moves nothing.
- **`researching` becomes `reading`**, and "planning research" becomes "planning read". In Progress has a `reading` step too, so a phase is read with its lane, never by its word alone (`agent-kinds.mjs` `inPhaseOf`). A started task the owner blocked shows in Todo while it keeps its In Progress step, so the lane that counts is the one the phase was stored under.
- **A migration** moves each stored `researching` task, brief and queued launch to the reader, in the item files and the Done archive. A run's own record keeps its kind, so an agent running at the update ends as what it is.

## Consequences

- Threads from before read as they did: a reviewer's findings, a research answer and their request lines still draw, and a past run keeps its name.
- A reviewer running at the update has no `reviewer post`; it can still use `answer post`.
- A reader is drawn blue as every planner is, where a reviewer was grey.
- **Reviewers** now means only the people who review a PR.
