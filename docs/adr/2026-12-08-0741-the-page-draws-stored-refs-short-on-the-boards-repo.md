# The page draws stored refs short on the board's repo and in full outside it

Status: accepted (#1501, 12/08). Follows [agents pass each PR, issue or ticket as a ref object](2026-12-08-0634-agents-pass-each-pr-issue-or-ticket-as-a-ref-object.md), whose thread view wrote every placeholder out as its long form until the page drew refs itself.

## Context

A thread line keeps its words with `{ref1}`, `{ref2}` … and the refs beside it, `{type, project, id}`. The owner (12/08, on the parent task): the board shows its own repo short, "with full object backing it", and every other ref in full; a PR and an issue both read `#N`, the object's type and a status icon telling them apart.

## Decision

**The page draws a line's refs from the objects, never from its words.** `domain.mjs threadOf` hands the page the line's words with their placeholders and the refs beside them; `ui-threads.js` passes a line's refs to `ui-links.js linkText`, which draws each `{refN}`:

- on the board's repo, short: `#N`; anywhere else, the long form: `owner/repo#N`, or `TEAM-N` for Linear;
- a ref that is a card's ticket (`owner/repo#N` on the card's repo, or its Linear id) opens that card, as a typed `#N` and the card chips do, ending with the card's lane ring as its status icon: the object routes it (the owner: "allow routing correctly"); on that card's own thread it links to its page instead ([a card's own ticket on its thread links to its page](2026-12-10-1440-a-cards-own-ticket-on-its-thread-links-to-its-page.md));
- any other ref links to its own page: `/pull/N` for a PR, `/issues/N` for an issue, the Linear issue in the workspace of the board's cards on that team (text, unlinked, for a team the board has no workspace for);
- a placeholder with no ref stays as written.

**The board's repo** is the thread's card's repo, else the one repo every card on the board is on; a board across several repos has none, so its refs show in full off a card and a bare `#N` there stays text.

**The owner's own typed `#N`** has no stored ref: it keeps today's link (a card whose ticket it is, a PR on the card, else the board's repo), PR or issue alike, since GitHub numbers them as one and redirects between `/pull/N` and `/issues/N`. Lines written before stored refs keep their links.

A Linear ref shows `TEAM-N` on its own team too: that is the form its card's chip and every Linear id already show.

## Consequences

- `item thread`, the Linear mirror and the push still write each placeholder out as its long form, since they leave the page.
- Other page text with refs (notes, triage summaries, replies) was written as `[owner/repo#N](url)` links and shows as written.
