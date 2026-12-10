# A card's own ticket on its thread links to its page

Status: accepted (#1583, 12/10). Amends [the page draws stored refs short on the board's repo and in full outside it](2026-12-08-0741-the-page-draws-stored-refs-short-on-the-boards-repo.md).

## Context

That decision made a stored ref that is a card's ticket open that card. A card's own thread names its own ticket: the "Pulled in from GitHub issue" line, the "Created ticket … on GitHub" line, a landing line. There the link opened the card the owner was already on, never the issue. The owner (12/10): "Pulled in from GitHub issue Should link to the actual GitHub issue, not the ticket".

## Decision

**A stored ref that is the drawn card's own ticket links to its GitHub issue or Linear page;** a ref that is another card's ticket still opens that card with its lane ring. `ui-links.js linkContext` returns the `key` of the card whose text it links, and `storedRef` compares the ticket's card to it.

The owner's own typed `#N` keeps its link as before: the change covers stored refs only.

## Consequences

- Any text drawn with a card's link context (its thread, its notes) links that card's own ticket out to its page.
- Text drawn with no card (`linkContext(items, null)`) has no own ticket, so every card's ticket there opens its card as before.
