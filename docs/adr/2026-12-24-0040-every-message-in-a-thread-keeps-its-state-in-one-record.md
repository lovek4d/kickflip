# Every message in a thread keeps its state in one record

Status: accepted (lovek4d/kickflip#1951). Amends [each message keeps one stored state until it is answered](2026-12-23-2345-each-message-keeps-one-stored-state-until-it-is-answered.md), [a message stays in the thread where it was read](2026-12-21-1820-a-message-stays-in-the-thread-where-it-was-read.md) and [reading the owner's words takes their task](2026-12-23-2011-reading-the-owners-words-takes-their-task.md).

## Context

Typed messages and new asks had a stored record. The owner's taps and submitted answers, agents' asks and words from Slack, Linear and GitHub still read their state from three older stamps, and a tap's thinking… ended at any agent's command on its card, a planner's own among them.

## Decision

Every message a thread draws keeps its record in data/messages.json, and `message-state.mjs` `endsOn` says what ends it:

| Ends on | Messages |
|---|---|
| words: an answer of the orchestrator's on the card | the owner's typed messages, New tasks' asks |
| act: any of the orchestrator's commands on the card, or the start of the run it asked for | the owner's taps, a Start with words among them, agents' asks, words from Linear and GitHub, answers submitted before 2026-12-04 |
| reply: only a reply to it | submitted answers, Slack messages |

- A reply to any message ends it, and a reply to one answer ends its whole submission.
- **A tap ends when its run starts.** An agent's own `builder start` ends the taps that asked for that run, read or not. A Start's words nobody read yet still wait to be read. Other commands of a planner's or builder's end nothing and take nothing up.
- **The card's own facts stay on the card.** A no-reply mark, a fold, an ask's sorting and the close end a message too, and are read beside its record.
- **A message only a reply ends is never answered for lack of a record.** Any other one read with no record was answered. A Slack message or a submission is owed its reply until it has one, so a lost record can't lose its wait.
- **The orchestrator's `item thread` takes its task** when it handed over words of the owner's there, as `inbox read` of that task does. One that handed over none takes nothing, and neither does one of another task while a topic is held, since it is also how the orchestrator looks at another task.

A second fill, `stored-kinds`, writes these kinds' records from what each thread drew before it. delivered.json's `taken` is written no more, and is read only for the place of a message from before. Amended by [the working marks go, and a handover has one stamp](2026-12-24-0135-the-working-marks-go-and-a-handover-has-one-stamp.md): `taken` is gone, and so is working.json. acted-on.json paces waits. A board not filled yet still reads the older stamps, which is what the fills read.

## Considered

- **Linear and GitHub messages that end only at their own reply**, as Slack's do. They have no wait of their own ([comments on a board's Linear issues reach its tasks](2026-12-05-1458-comments-on-a-boards-linear-issues-reach-its-tasks.md)) and no no-reply mark, so one that needs no words would never end.
- **One rule for a Start's words, its footer and its reply wait.** The footer ends as a tap's does and the wait at the orchestrator's next line, as before.
