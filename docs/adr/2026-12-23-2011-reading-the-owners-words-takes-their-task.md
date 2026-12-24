# Reading the owner's words takes their task

Status: accepted (lovek4d/kickflip#1945). Amends [the orchestrator hears a message at once, the current task's first](2026-12-22-1800-the-orchestrator-hears-a-message-at-once-the-current-tasks-first.md), reversing its read that takes no task, and [the orchestrator works on one topic, and its line releases it](2026-12-14-2330-the-orchestrator-works-on-one-topic-and-its-line-releases-it.md).

## Context

The wake tells the orchestrator to run `inbox read` with no task, so that reading would not switch it to another task. Since only the topic reads thinking…, a message then read waiting… while the orchestrator worked on it, and often turned to thinking… just as the reply landed. It also stayed at the bottom of its thread until then ([a message stays in the thread where it was read](2026-12-21-1820-a-message-stays-in-the-thread-where-it-was-read.md)). The owner: "I feel like I rarely ever see thinking now, just waiting till reply. Can we improve that? It's also damaging handling a messages placement in a thread".

## Decision

- **A read of every task takes one.** The orchestrator's `inbox read` with no task takes the first task it printed, and that task's messages are taken up then. A topic held already stays, with `--keep` or without, and the read takes nothing else; new words on a kept topic owe an answer again.
- **The next follows the answer.** When an answer releases the topic, the task with the oldest of the owner's words read and not taken up becomes the topic at once. So of several messages one always reads thinking… and the rest waiting….
- **Only within the turn that read them.** The turn began at the watcher's wake (`board/left-idle.mjs` `turnBegan`). Words read before it take no topic by themselves.
- **Another person's words take nothing.** Words from Slack, Linear or GitHub with a sender's name, and an ask filed from there, take the topic only as `inbox read <key>` does.
- **The answer is owed from the read.** A command that would take another task is refused until the read one has its line, and the Stop hook holds the turn's end on it, as for a task taken by name. The refusal names the one line that clears it, and a line, reply, brief or verification on another task still passes. Letting every command pass until the orchestrator's first command on the read task was turned down: the topic could then be left without a word, the gap [every card the orchestrator takes up is answered before it moves on](2026-12-21-0810-every-card-the-orchestrator-takes-up-is-answered-before-it-moves-on.md) closed.
- **Intake is never held up.** `item triage` of a New task beside a topic passes, takes nothing and leaves that task's messages waiting, so it takes its turn after.

## Consequences

- `inbox read <key>`, the wake's order and the refusal of a line that would cross an unread message are unchanged.
- When a topic ends without a command, as when a land closes its task, the other words read wait for the orchestrator's next answer in that turn, or a command on their task.

**Amended 2026-12-23 (lovek4d/kickflip#1950):** a typed message or a new ask read and not answered becomes the topic at its turn whichever wake it came with; "only within the turn that read them" holds for the owner's taps alone ([each message keeps one stored state until it is answered](2026-12-23-2345-each-message-keeps-one-stored-state-until-it-is-answered.md)).
