# A question posts when it is added

Supersedes [a grill's questions appear together, once the grill is done](2026-11-06-0100-a-grills-questions-appear-together-once-the-grill-is-done.md), and the screening of a finished grill's questions in [every signal that wakes the orchestrator says what to do](2026-11-07-0043-every-signal-that-wakes-the-orchestrator-says-what-to-do.md).

Two questions sat staged behind a running research planner, out of the owner's sight, until it ended. The owner: "The board should not hold questions, they should post when ready. Multiple questions coming in over time is fine".

- **`question add` posts at once**, whoever adds it and whatever runs on the task: a grill, prototype, research or visual planner holds nothing back. Each batch gets its own questions-added line and push.
- **No staging, no screening.** `data/staged-questions.json` and `data/screening.json`, the screen wait, the minute's 15-minute unscreened publish and `question publish` go. A planner's record closing (done, failed, stopped, held, handed back) publishes nothing, since nothing waits.
- **`question settle` closes an open question** the board already answers, after it posted: it resolves "Settled by the orchestrator, answered in <where>: <note>" and writes the answer into the task's notes. It refuses the open prototype question, which is the owner's, and a question already resolved unless its task is staged (a stale answer after a block, as before).
- **A prototype question still waits for its takes to render**: `question add` refuses it until every take renders ([a prototype question publishes only when every take renders](2026-11-07-0900-a-prototype-question-publishes-only-when-every-take-renders.md)), since it can't be answered before then.
- **Migration `publish-staged`**: as each board server starts, the questions still in `data/staged-questions.json` post, each task's in the order added; a task gone from the board has its dropped. Both files go.

## Consequences

- The grill's brief says each question reaches the owner as it is added, so a grill adds one once it is final.
- A grill's questions can arrive in several batches; an earlier one the owner answered resolves "Followed by" the next, as any answered question on the task does when Claude acts on it.
- The `screen-timeout` thread line keeps its text for the threads that hold one; nothing writes it now.
