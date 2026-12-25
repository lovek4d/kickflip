---
status: accepted
---

# Every button under a thread box sends its text

The owner on #1710 (12/17): "done and block should send the text box as well, any buttons below the thread text box also submit text".

Reply, Implement and the planner chips already posted what the box held. Block, Unblock, Done, Reopen and Cancel sent only their tap, so whatever was typed stayed in the box unsent.

- **The box's text and files ride with the tap.** In the thread box, a Block, Unblock, Done, Reopen or Cancel, by click or ⌥↵, reads the box after its confirm (or the Block sheet's pick) and queues the tap with `text` and `attached` in one outbox entry. The box and its draft empty as Reply's do (`B.drafts.send`). A No on the confirm, or closing the Block sheet, leaves the text in the box. An empty box sends the tap alone, as before.
- **The server says it before the tap.** `tap-say.mjs` `tapPlanSaying` puts a `say` effect ahead of `tapPlan`'s effects for these taps when the body has text or files; `server.mjs` `applyTap` writes it as an `item-message` event, so the owner's message reaches the thread and wakes the orchestrator as any reply does, ahead of the tap's status line. A Done card stays Done when the message is posted ([A Done card stays Done when commented](2026-11-18-2359-a-done-card-stays-done-when-commented-and-only-reopen-moves-it-back.md)).
- **The row above the thread has no box**, so its Block and Done stay taps alone ([A button without a text box posts a keyed status line](2026-11-06-0021-a-button-without-a-text-box-posts-a-keyed-status-line.md)).

Amended by [a block says what ends it](2026-12-24-1115-a-block-says-what-ends-it.md): Forever's words come from the box and are the block's own line, so that tap sends no message. Amended by [a tap's message names the tap it came with](2026-12-24-1650-a-taps-message-names-the-tap-it-came-with.md): the message carries the tap's `sendId` as `saidWith`.

Considered: carrying the text on the tap's own event, with the thread drawing it from there. A thread message is an `item-message` everywhere the board reads one (waits, footers, Slack mirroring), so a second kind would need each of those taught it.
