# A grill's last answer waits on the orchestrator's review, not an Implement tap

Status: accepted. Amends 2026-11-18-0100-implement-is-only-the-cards-tap and 2026-11-12-1400-a-grill-ends-asking-to-implement-prototype-or-discuss.

## Decision

A grill planner ends its round with no Implement ask: its brief tells it never to run `thread --implement`. When the last question of a grilling card is answered, `moveOnAnswered` returns the card to discussing and marks no Implement ask. The answers wait on the orchestrator, as any owner answer does, until its next thread line. The orchestrator folds them, then offers Implement (`thread --implement`) or asks more.

No grill-posted Implement ask carries over any more. The boot migration that closes an older next-question leaves the card to the orchestrator the same way: it marks no Implement ask.

A prototype gate answered yes still moves the card to prototyping. One answered no, in either order or asked alone, keeps gates.prototype no and returns the card to discussing the same way, marking no Implement ask. A grill that ends having asked nothing, on a card with no kept prototype answer, still leaves the planner-unasked fault for the orchestrator (2026-11-11-1300).

## Why

The owner: "every grill should not mark it automatically, orchestrator makes that decision after review". Lighting Implement at the end of every grill, by the board or by the planner's own ask, asked the owner to tap on a plan nobody had reviewed.
