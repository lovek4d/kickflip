# A bumped card shows an orange up arrow

Amended by [what blocks a bumped task gets a soft bump](2026-12-30-2234-what-blocks-a-bumped-task-gets-a-soft-bump.md): a soft-bumped card shows the arrow as an outline. Amended by [a soft bump is the bump's arrow in grey](2026-12-31-1956-a-soft-bump-is-the-bumps-arrow-in-grey.md): it shows the arrow in grey.

A bumped card showed only as an orange-filled "…", which names no bump and reads like the menu's own state.

A bumped card now carries an orange up arrow to a bar on its row, between the lit bell and the "…": bell, arrow, "…". The menu's Bump and Unbump items draw the same icon (`arrow-to-bar` in `ui-icon-text.js`), Bump's icon from before the row had one. It first drew a double chevron, and the owner asked for the arrow back (lovek4d/kickflip#1645). The arrow's tap unbumps with no confirm, as the lit bell's tap takes the bell off; it is disabled while a bump or unbump is sending. The "…" no longer fills orange, and with a hover pointer it hides until the header is hovered, like any card's. This replaces the filled "…" of [A card's menu narrows the board to its chain](2026-11-17-1100-a-cards-menu-narrows-the-board-to-its-chain.md) and [Build on a blocked card queues it, and blocked, bumped and Action needed leave the badges](2026-11-03-0301-build-on-a-blocked-card-queues-it.md); the menu's item order stays.

The card's top-right buttons and its menu moved to `ui-card-actions.js`, loaded before `ui-cards.js`.
