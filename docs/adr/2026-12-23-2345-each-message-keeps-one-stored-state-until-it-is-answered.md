# Each message keeps one stored state until it is answered

Status: accepted (lovek4d/kickflip#1950). Amends [every wait on the orchestrator is listed, and working is display only](2026-11-13-1800-every-wait-is-listed-and-working-is-display-only.md), [a card reads thinking from its event's delivery until the orchestrator writes](2026-11-15-1700-a-card-reads-thinking-from-its-events-delivery-until-the-orchestrator-writes.md), [the orchestrator works on one topic, and its line releases it](2026-12-14-2330-the-orchestrator-works-on-one-topic-and-its-line-releases-it.md), [every card the orchestrator takes up is answered before it moves on](2026-12-21-0810-every-card-the-orchestrator-takes-up-is-answered-before-it-moves-on.md), [a message stays in the thread where it was read](2026-12-21-1820-a-message-stays-in-the-thread-where-it-was-read.md), [reading the owner's words takes their task](2026-12-23-2011-reading-the-owners-words-takes-their-task.md) and [only the orchestrator's own words pick a wait up](2026-12-23-2100-only-the-orchestrators-own-words-pick-a-wait-up.md).

## Context

Whether the owner's message was answered was worked out in each place that asked, from stamps kept for other reasons: the last command on the card (acted-on.json), the last line in its thread, the topic, the handover. The places disagreed. A tag, a note, a verified build or a planner's line ended thinking… under a message nobody had answered, while the reply wait stayed open; and a message whose turn came after another wake never read thinking… at all.

## Decision

- **One record per message.** data/messages.json holds `{since, messages: {<event id>: {read, taken, answered: {at, by} | null}}}` (`board/messages.mjs`). The footer, the message's place in the thread, the reply wait, the topic, the Stop hook and a handoff's list all read it, through `board/message-state.mjs`.
- **What answers.** The orchestrator's words to the owner (a line, a reply, a move that carries `--text`), a question it posts, an agent it briefs, and its words to the task's builder. The table is `message-state.mjs` `effectOf`, applied in one place, `topic.mjs` `topicAfter`. Everything else leaves the message thinking: a tag, notes, a ticket made, a bare move, a verified build, the board's status lines, and any other agent's lines and commands.
- **A message always gets words.** `item set --working ""`, `item set --done`, `builder verified`, `builder defer` and a Slack `--no-reply` end a topic no message is owed on, and can't let go of one with a message unanswered.
- **A line answers the card, a reply its message.** A line answers every message read on its card before the command began. A reply to one message answers that one, and the others keep the topic.
- **Read by the orchestrator alone.** Only its `inbox read` and `item thread` hand the owner's words over. A planner's `item thread` prints them and leaves them unread.
- **The next one is whichever is read and unanswered,** oldest first, from any wake. A card that closed under a message still holds it.
- **A new ask** is a message like the others: sorting it says nothing to the owner, so it reads thinking… until its answer. Folding it into another task ends it, since that task's thread has it.
- **Typed messages and new asks only.** Taps, a Start with words among them, submitted answers and words from Slack, Linear and GitHub keep the older stamps, so acted-on.json, working.json and delivered.json's `taken` stay for them. Amended by [every message in a thread keeps its state in one record](2026-12-24-0040-every-message-in-a-thread-keeps-its-state-in-one-record.md).

## The fill

The `stored-messages` migration writes the records from what each thread drew before it, so nothing changes on the page and nothing answered opens again. A board reads its records once `since` is set; before that its messages read by the older stamps, which is what the fill reads.

A message handed over with no record was answered. So a read writes the record before the handover's stamp, and the records of messages whose task left the board are dropped.

## Considered

- **Refusing the silent command** instead of keeping the message open. The orchestrator tags and notes while it works on an answer, and a refusal would only order those commands.
- **Storing the card with the record.** An ask's card changes when it is folded, so the card is read from the event.
