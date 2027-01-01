# The Hub at the sidebar's top is a filled panel

Status: accepted (owner, 12/31, lovek4d/kickflip#2302). Amends [the hub stays at the sidebar's top](2026-12-31-1843-the-hub-stays-at-the-sidebars-top.md) on how the top looks and how the selected Hub shows.

Amended by [a tap anywhere on the Hub's panel opens the Hub page](2027-01-01-0459-a-tap-anywhere-on-the-hubs-panel-opens-the-hub-page.md): the whole panel is the link and takes the selected fill.

In a card of its own, the Hub read as one more board. The owner picked the filled panel over a plain top and over the card.

- **The top is a panel**, edge to edge with square corners, in a shade of its own (`--hub-fill` in `shared/colors.css`), with a line under it. From 900px the sidebar's header is part of it. On a phone it goes on up under the clock, the drawer's shadow included.
- **The selected Hub is its row and word**, filled grey in a board card's shape, as a selected board is. Usage stays on the panel in its usual colours. Hover is a board's outline, never a fill.
- **A phone on its side has it edge to edge too**, so the sidebar keeps no padding at its sides: the list and the top each keep their own.

## Considered

A panel in the sidebar's own colour, with only a line under it: its orange words read worse in light (2.8:1 against 3.12:1), and the selected Hub turned the whole top grey.
