# Every card the orchestrator takes up is answered before it moves on

Status: accepted (lovek4d/kickflip#1794). Amends [the orchestrator works on one topic, and its line releases it](2026-12-14-2330-the-orchestrator-works-on-one-topic-and-its-line-releases-it.md).

## Context

A card reads thinking… while it is the orchestrator's topic. Any command on another card silently took the topic, and a turn that ended with a topic held turned it grey. Both let a card go quiet after thinking: the owner saw it taken up, then nothing. The owner's rule is that once thinking occurs, the card gets a response or a board agent's brief, even if it only says that another task comes first.

## Decision

- **No silent hand-off.** An orchestrator command that would take another card while the topic has no answer is refused before it runs, naming the held card and the command that answers it (`board/topic.mjs` `refuseLeaving`, called in `runCommand`). `inbox read <key>` is one of those commands. Commands that take nothing still go through: a line on another card, `inbox read` with no key, and a read.
- **What answers.** A thread line, reply or brief on the card. Notes alone don't, as they did before: they write no line the owner reads in the thread, so `item notes` takes the card like any other command and loses its `--keep`. So do the other commands that put the orchestrator's words on it: `question add`, `builder answer`, `builder defer`, `builder verified`, and `item set`, `item reopen` or `item review` with `--text`. "Checking T-N first, back after" is answer enough. `item set --done` and `--working ""` end the topic as before.
- **No quiet turn end.** `/api/working` names the topic that still owes an answer, and the Stop hook blocks the turn's end on it. Like its other checks, it blocks once a turn, so a broken session can't loop.
- **`--keep` answers and holds.** topic.json gains `kept`. Commands on other cards then act without taking them, the turn may end, and `item set --working` on another card is refused, since taking is all it does. Reading new owner words on the kept card with `inbox read` drops the mark, so they owe an answer of their own.
- **Grey goes.** The topic reads thinking… in one colour until its answer, whatever the watcher does. While the session is idle or its watcher isn't listening, nothing is being thought about: the card reads its wait or nothing, and its messages read waiting.
- **What holds nothing.** A topic whose card closed after it was taken (a land or a merge), or left the board, owes no answer. A Done card taken on the owner's message there still does. Folding the topic into another card takes that card.

## Consequences

- The session's turn (`domain.mjs` `turnOf`) no longer bounds the topic. It still bounds another board's question.
- A New task read with `inbox read` can't take a line until it is sorted, so it is triaged and then answered before another card.
- In the shared test fixture each command stands alone, with the last topic taken as answered; `boardTurn` runs commands of one turn.

Amended by [a turn never ends on a task left owing nobody](2026-12-23-0905-a-turn-never-ends-on-a-task-left-owing-nobody.md): the turn's end is also refused on a Todo task the orchestrator wrote on and left with no next step.

Amended by [each message keeps one stored state until it is answered](2026-12-23-2345-each-message-keeps-one-stored-state-until-it-is-answered.md) (lovek4d/kickflip#1950): `builder defer`, `builder verified`, `item set --done` and `--working ""` end only a topic with no message of the owner's unanswered, `builder resume` answers as `builder answer` does, and a card closed under an unanswered message still holds the topic.

Amended by [the orchestrator's line on a longer job reads working… until its answer](2026-12-24-0246-the-orchestrators-line-on-a-longer-job-reads-working-until-its-answer.md) (lovek4d/kickflip#1961): a line with `--keep` reads working…, the turn's end lets go of the task it held, a `--keep` on another task takes the topic, and `item set --working` is gone, `--working ""` now `--let-go`.

Amended by [a set that only links takes no task up](2026-12-30-2250-a-set-that-only-links-takes-no-task-up.md) (lovek4d/kickflip#2223): an `item set` whose only flags are links takes nothing and is never refused.
