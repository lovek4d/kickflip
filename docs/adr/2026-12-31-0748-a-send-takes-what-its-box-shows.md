# A send takes what its box shows

Status: accepted (lovek4d/kickflip#2266). Amends [composer drafts live on the server](2026-11-18-1200-composer-drafts-live-on-the-server.md): a box a send is taking from keeps its words as focus leaves it.

A box being typed in isn't redrawn with another device's newer draft. Sending from it took that draft anyway: a question's sheet read the draft rather than the card, and a reply, a New task or a tap from a thread box left the box first, which drew the newer words just before they were read.

## Decision

- **A send takes the words the box shows, and the pick the card shows**, never another device's that it hasn't drawn.
- **A composer box stays as it is from the tap until its words are taken** (`BoardDrafts` `keepShown`), a tap's confirm or Block sheet included.
- **What the send didn't take stays in the draft.** A reply or a New task shows it in the emptied box. An answered question draws no box, so a toast says the other device's note or pick is kept.

## Limits

- Files another device added to a composer's draft are still emptied with a send that took files.

## Considered

- **Writing what the box shows over the draft, then sending the draft.** The other device's words would be gone.
- **Holding the send back until the newer words are seen.** A press of Send would send nothing.
