# One table says which waits and events wake the orchestrator

Amended by [the owner's acts remind in a minute, the rest in ten](2026-12-24-1322-the-owners-acts-remind-in-a-minute-the-rest-in-ten.md): the reminder comes after 10 minutes, `request` marks the owner's taps as well as their words, `holds` says who else can have a wait, and `data/limbo-waits.jsonl` is gone. [Each pull request state that needs someone has code or a wait](2026-12-29-1400-each-pull-request-state-that-needs-someone-has-code-or-a-wait.md) adds the `pr-state` row.

#1908. Whether something wakes the orchestrator was decided in several places: the server split a check's opened waits, `wait-step.mjs` kept a list of request kinds, `limbo` was tested by name in the wake, the tone and the order, the page kept its own words for each kind, and the watcher held separate lists for record-only events, plain lines, card lines and the waits an event had already told of. The owner asked for something "like a wake orchestrator flag on thread status lines", and: "I figure anything with the flag could also have a waiting…/thinking… applied to it and the others could skip it. Naturally lines up".

Amends [a wait nobody owes wakes nobody](2026-12-23-0300-a-wait-nobody-owes-wakes-nobody.md), [every signal that wakes the orchestrator says what to do](2026-11-07-0043-every-signal-that-wakes-the-orchestrator-says-what-to-do.md) and [a thread entry that starts a wait reads waiting until it clears](2026-11-16-1100-a-thread-entry-that-starts-a-wait-reads-waiting-until-it-clears.md).

## Decision

- **A row per wait kind** (`board/wait-kinds.mjs` `WAIT_KINDS`): the step it owes in the words Active waits draws, and `wakes`, which is `at once` or `if it lasts`. A wait that wakes if it lasts opens quietly and joins the 15-minute reminder. `request` marks the kinds that hold the owner's unread words, reminded of every minute. A wait whose kind has no row throws where it is timed.
- **`waitsStep` decides, the server writes.** It returns `waking` and `quiet`; the server writes the first as `orchestrator-waits` and the second as the record-only `waits-history`.
- **A row per event kind** (`bin/event-lines.mjs` `EVENT_KINDS`): whether it wakes, the line it prints, and the wait it opens, which then wakes nobody a second time.
- **`script-run` no longer wakes.** Its line only said that the result would follow, and the result wakes.
- **`investigate` wakes if it lasts.** It opens as the orchestrator sorts a task, so the session already knows.
- **`limbo` goes.** A sorted Todo task that owes nobody anything opens no wait, wakes nobody and joins no reminder. The end of the turn that left it catches it instead ([a turn never ends on a task left owing nobody](2026-12-23-0905-a-turn-never-ends-on-a-task-left-owing-nobody.md)). A task in a planner's phase with no brief, planner or question keeps a wait, `unplanned`. A reader's posted report is the `run` wait's.
- **A red status line names the wait that carries its fault, or says `wait: null`** (`board/hub-lines.mjs`), and a test refuses one that says neither. While that wait is open its newest such line reads waiting…, then thinking…. A line that names no wait reads neither. A failed build's line names `build-failed` ([one Build button carries a task's build](2026-12-23-0345-one-build-button-carries-a-tasks-build.md)).
- **The failed-push line is written after the task has moved**, so it falls inside the wait it names.

## Consequences

- `data/limbo-waits.jsonl` keeps its name and its content: how long the owner's last word waited.
- A list stored by an older board can hold a `limbo` wait. It starts no orchestrator and clears on the next check.

## Considered

- **A `wakes` flag on each status line.** No: most waits start with no line, and a line and its wait could then disagree. The line names the wait and the wait's row says whether it wakes.
- **Keeping `limbo` as a wait that wakes if it lasts.** No: the 15-minute reminder would still name the whole backlog.
