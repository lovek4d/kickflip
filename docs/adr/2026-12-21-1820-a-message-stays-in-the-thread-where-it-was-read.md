# A message stays in the thread where it was read

Status: accepted (lovek4d/kickflip#1802). Amends [a waiting message draws last, and an answered one above its answer](2026-12-05-0220-a-waiting-message-draws-last-and-an-answered-one-above-its-answer.md).

## Context

A waiting message draws last in its thread, and a thinking one drew where its words were handed over. Once answered it moved again, down to just above its answer, past the lines written while the orchestrator worked on it. The owner: "Messages should actually go in the thread where they are read. They should only stay at the bottom of the thread while they are sending or waiting, thinking places them at that position".

The handover is not when thinking starts. One `inbox read` hands over the words of every card, and each card then waits its turn to be the orchestrator's topic, so a message placed at its handover would jump above the lines written while it still waited.

## Decision

- **One move.** A message draws last until its card is taken up, then takes its place at that time and keeps it, thinking, answered, replied or cleared. Lines written before are above it; the answer and everything later are below. It still shows the time it was sent.
- **The time is stored.** data/delivered.json gains `taken`, `{<event id>: ts or null}`: null from the handover (`marks.mjs` `markDelivered`) until a command acts on the card (`topic.mjs` `topicAfter`), which stamps every message of the card not taken up yet. `threadOf` gives it to the page as `placed`.
- **Which time.** When the command takes the card, or answers it without having taken it, the time is the command's start, so the lines the command writes are below the message. When the card was the topic already, it is when the card was taken, or the handover for words handed over since.
- **Any agent's command counts.** A planner's line or notes on a card end its messages' wait as the orchestrator's do (acted-on.json), so they take them up too. Only the orchestrator's commands move the topic, as before.
- **Taken up together.** Messages of a card taken up by one command share its time and draw in the order sent.
- **Never below its reply.** A message's place is the earlier of that time and its first reply.
- **No stamp.** A message handed over before the board kept `taken` draws at its handover. One with neither draws at its own time.
- **A reply to an answer or an ask is on its card.** `topicAfter` finds the card of any replied event, an answer's through its question and an ask's through its task. Before, such a reply neither released the topic nor would have taken the message up.
- **`answeredBy` is gone.** `threadOf` named the line that answered a message only to place it.

## Consequences

- A reply no longer sits directly under its message when other lines came between, and then it quotes the message, as a reply always has.
- A message cleared by no command, such as by a land that closed its card, keeps a null stamp and draws at its handover.

**Amended 2026-12-23 (lovek4d/kickflip#1950):** a typed message's and a new ask's time is its record's `taken` in data/messages.json, and only the orchestrator's commands take it up, since no other agent's line answers it ([each message keeps one stored state until it is answered](2026-12-23-2345-each-message-keeps-one-stored-state-until-it-is-answered.md)). Where a message draws is unchanged.
