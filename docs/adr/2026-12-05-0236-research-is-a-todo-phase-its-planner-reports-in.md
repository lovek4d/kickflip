# Research is a Todo phase its planner reports in

Amended by [a task's agents say who it is with, and no phase does](2026-12-30-1922-a-tasks-agents-say-who-it-is-with-and-no-phase-does.md): research is no phase. A task filed for a reader is discussing, and its report moves nothing.

Superseded in part by [research and review are one reader agent](2026-12-23-0100-research-and-review-are-one-reader-agent.md): the phase is reading, a reader works it, and its answer is one markdown report. Amended by [a builder's line starts at its briefing](2026-12-26-0930-a-builders-line-starts-at-its-briefing.md): a task in reading reads discussing.

A research task (benchmark the CLI against an MCP server) went through Implement: its builder measured, wrote a report, made no commit, and handed back. Verified, the land refused with nothing to land and resumed the builder to make a commit, and the orchestrator closed the task itself. The owner (12/04): only builders need Implement; Todo tasks may spend tokens, Implement is about code and commits. They then asked for researching as a phase like prototyping, back to discussing once the report is posted, and `/research` in an ask with no new buttons.

## Decision

- **researching is a Todo phase**, after prototyping (`PHASES.todo`). `item triage`, `item set` and `item add` take `--phase researching`; entering it owes the orchestrator's research brief, as grilling and prototyping owe theirs. It is never ready: a task goes ready only from staging.
- **A research planner runs it.** `item brief <key> --kind research` moves the task to researching and the board server launches the planner from the brief, as it does grill and prototype planners (`domain.mjs` `PLANNER_PHASE`, `briefsDue`; `runs.mjs` `startPlanner`). The planner (`headless.mjs` `researchBrief`, Opus) reads the code, measures in a scratch folder, places its report with `artifact add`, writes its findings into the notes with `item notes`, and commits nothing. The card reads researching while it runs, as the other planners read their phase.
- **Its report takes the task back to discussing.** The planner's `builder done` moves a researching task with a page placed since the planner started to discussing (`runs.mjs` `stopPlanner`); from there the owner taps Done, asks for another round, or Implements it as a build from its notes. A planner that ends with no report leaves the `planner-unasked` fault, "without posting its report", and the task waits on the orchestrator.
- **An ask starting `/research` is filed straight into researching.** The rest of its words are its title's source and its research brief, written into the notes as "Brief for research round 1", so the server launches the planner with no triage and no brief from the orchestrator (`asks.mjs` `newAskCard`, `fileAsk`). The New task sheet gets no new control. `domain.mjs` `slashAsk` is the one parse of an ask's slash command, where a later command joins.
- **A build with nothing to land never resumes its builder.** A land refused because the branch has no commits, or none that change anything, is marked `nothingToLand` (`checks.mjs`), and `builder verified` reports it without resuming the build's builder ([a failed land resumes its builder](2026-12-04-0900-a-failed-land-resumes-its-builder.md) holds for every other refusal).
- **The guidance**: the staging and intake waits' Next, `--help` and docs/reference.md say research, benchmarks and audits go to researching, never ready.

## Consequences

- Whether a task's notes are research only is the orchestrator's judgment at staging; the board has no field for it and refuses nothing on it. A researching task can't go ready because it isn't staging.
- A review or audit that should end on questions per finding still follows [a report card ends on its report and the owner's Done](2026-11-21-1530-a-report-card-ends-on-its-report-and-the-owners-done.md).

The /research parse here (`slashAsk`, first word only) gave way to one parse of every slash word from every source: [a slash word is its button's intent from every source](2026-12-09-0336-a-slash-word-is-its-buttons-intent-from-every-source.md).
