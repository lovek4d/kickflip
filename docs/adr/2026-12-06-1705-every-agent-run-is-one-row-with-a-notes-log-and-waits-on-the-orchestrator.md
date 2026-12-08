# Every agent run is one row with a notes log and waits on the orchestrator

The owner (12/06) asked for reviewers and research runs to share the builder's status-line seam: each agent writes an MD notes file, linked from its line and opened like the task's notes; each reviewer and researcher gets a collapsed section like the builder's; and every agent's waiting… and thinking… become orchestrator waits the orchestrator must answer, its job being brief, wait, reply to output. The prototype round drew three takes and the owner picked A, one row per run.

## Decision

- **One row per run.** Every agent run a task launches (builder, reviewer, research, grill and prototype planners, artifact, helper) is one closed row in the thread, as the builder's fold was ([one agent's status lines fold into one line](2026-11-07-0700-one-agents-status-lines-fold-into-one-line.md)): "<agent> · <where its run is> · <time> · Notes". Open, it holds the run's lines and, for a reviewer, its findings message (`threadOf` gives a findings line its reviewer's `run`), so the findings no longer sit apart from the run.
- **Where a run is.** thinking…, counted from its start, while it works; a reviewer keeps what it reviews, "Reviewing the diff (2m)", the owner's earlier pick. waiting on the orchestrator…, counted from its end and orange whatever the agent, once a planner run ended and the orchestrator owes its output an answer. Else finished, green.
- **The run wait.** A planner run (grill, prototype, research, artifact, reviewer) that ended from `RUN_WAITS_FROM` on waits on the orchestrator, kind `run`, from its end, until the orchestrator answers it: its own message, a command it ran, its answer to a builder's ask, the questions it published, or another agent's start (a brief). The board's own lines and the owner's words answer nothing. A reviewer's wait says to fold the findings into the notes, as the posted-review limbo wait did; a run whose unasked or unplaced wait already says what it lacks gets no second wait. A build's hand-back keeps its own waits (calls, checking), so builders get none. The cutoff keeps runs that ended before this change from waking every old task.
- **Run notes.** Each agent keeps a markdown notes log of its run in a file of its own and sends it whole with `builder notes <key> --file <notes.md>` (MCP `builder_notes`) after its start and each time it grows; every brief but the lander's and the rebase run's says so. The board keeps it in `data/run-notes/<file>__<id>-<start ms>.md` and names it on the record (`notes`), which a past run keeps; the row's Notes link opens it in the reader sheet (`GET /api/run-notes`), which reads it again every 3 s while it shows. It is not the task's notes, which stay the orchestrator's.

## Consequences

- A resumed run still adds to its own row; a resume opening its own row when other lines came between is a separate task.
- A planner run ending on a task whose orchestrator was mid-turn reads waiting until the orchestrator writes on the task, even when its next step was already under way: the reply is owed by design.
- The reviewer prompt's "no notes" now reads "no task notes", since a reviewer keeps run notes.

Superseded in its row by [a run is one line and its notes open in the reader sheet](2026-12-07-1557-a-run-is-one-line-and-its-notes-open-in-the-reader-sheet.md): the row is one line with no fold, its lines draw under its notes in the reader sheet, and its words read running, waiting, failed or finished.
