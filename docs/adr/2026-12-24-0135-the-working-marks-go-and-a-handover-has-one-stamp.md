# The working marks go, and a handover has one stamp

Status: accepted (lovek4d/kickflip#1960). Amends [every message in a thread keeps its state in one record](2026-12-24-0040-every-message-in-a-thread-keeps-its-state-in-one-record.md), [sorting an ask refuses an edit the orchestrator hasn't read](2026-11-12-1300-sorting-an-ask-refuses-an-edit-the-orchestrator-hasnt-read.md), [requests arrive as a signal, and inbox read hands over the words](2026-11-18-1300-requests-arrive-as-a-signal-and-inbox-read-hands-over-the-words.md), [the working build reads the stamps of acted-on, working and delivered](2026-11-27-2345-the-working-build-reads-the-stamps-of-acted-on-working-and-delivered.md) and [working and delivered marks write under the store lock](2026-12-09-1600-working-and-delivered-marks-write-under-the-store-lock.md).

## Context

A handover was written twice: data/working.json marked four kinds of event working, and data/delivered.json stamped every kind handed over. Since each message has a record of its own, the working mark said only two things nothing else did: that an event which is no message was picked up, and when an edited ask's latest text was read. delivered.json's `taken` was read only for where an old message draws.

## Decision

- **data/working.json is gone**, with `markWorking`, `restampWorking` and `readWorking`.
- **Picked up is the handover.** `message-state.mjs` `pickedUpAt` answers for an ask, a thread message, an overnight triage and another board's question: a message's read from its record, the others' stamp in delivered.json. Any other kind handed over is not worked on until a reply, since it clears by its own command.
- **An edited ask's record holds `text_read`**, when the orchestrator was last handed its text, by `inbox read` or by the refusal that printed it. It is written in the same edit as the message's state and changes none of it, so an unread ask whose edit a refusal printed is still unread.
- **delivered.json holds `since` and `events` alone.** Where a message was taken up is its record's `taken`.
- acted-on.json, topic.json and `item set --working` stay as they were.

## The move

`working-to-delivered` runs before the two migrations that fill the records, and stamps the events marked before a board kept stamps. `drop-working` runs after them: an edited ask's mark becomes its `text_read`, each `taken` time becomes its event's handover stamp, so an old message without a record still draws where it was taken up, and both old marks go.

## Considered

- **Records for every old message with a `taken` time.** A record goes when its task leaves the board, so an archived task's thread would have lost the place all the same.
- **An agent-added card's intake wait picked up by its handover**, as an ask's is. It never was, and it would be reminded of less often.
