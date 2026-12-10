# Blocked and staged read blue

Revised by [block lines read blue and staged orange](2026-12-10-0115-block-lines-read-blue-and-staged-orange.md): staged is orange again, and the Unblocked thread lines are blue.

#1567. The owner: "i think blocked and staged footers should be blue instead of orange. to make orange more strictly immediate attention needed". [Colour says who's waiting](2026-11-01-1817-colour-says-whos-waiting.md) put a card's blocked words (by a task, by the owner, until a time) and its staged phase word in orange, beside Action needed and a builder's line, so orange no longer singled out what needs the owner now.

## Decision

- **A card's blocked footer words are blue** (`--color-info`): `.card-blocked`, the words for a block by a task or until a time and its reason, and `.card-owner-block`, the owner's block (`board/public/style.css`).
- **Every other blocked mark is blue too**: the Blocked filter chip (`ui-cards.js` `FILTER_BOXES`), a blocked card's tone on its lane's glance mark and an In Progress card's "Blocked by" word (`app-pane.js` `cardTone`, `buildState`). A blocked card that also carries Action needed keeps orange there, and a red fault keeps red.
- **The staged phase word is blue**: `ui-cards.js` `PHASE_LOOK` staging takes `info`, and the "Marked as staged" thread line's tone (`domain.mjs` `COMMAND_TONES.staged`) is blue to match.
- **Orange narrows** to attention and work the owner or an agent acts on now: Action needed, the Needs you box, a builder's line, Working and Starting. AGENTS.md's colour priority and CONTEXT.md's Colour rule list blocked and staged under blue.

## Unchanged

The Unblocked thread lines stay orange (the card moves again), as do Action needed and the Needs you box, and a pausing build's "pausing · blocked by" word, which is a builder still running.

## Consequences

A blocked or staged card reads as something to see, not to act on; an orange footer word now means work is happening or waits on the owner.
