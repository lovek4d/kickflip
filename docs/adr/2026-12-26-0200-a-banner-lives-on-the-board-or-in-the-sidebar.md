# A banner lives on the board or in the sidebar, never both, and the sidebar opens at its top

lovek4d/kickflip#2098. Amends [phone headers sit at the bottom, with boards nearest the thumb](2026-10-31-1532-phone-headers-sit-at-the-bottom.md) on where the sidebar opens, and [the update row shows only New version and Reload](2026-11-06-0800-the-update-row-shows-only-new-version-and-reload.md) on where the row sits.

Amended by [the hub stays at the sidebar's top, over Pages, the boards and New](2026-12-31-1843-the-hub-stays-at-the-sidebars-top.md): the list starts at its end and then keeps its place, and the update strip is the head of the top, which the list doesn't scroll beneath.

## Context

The drawer opened at its list's bottom, so the boards were by the thumb. With enough boards the Hub row and the update row then started out of sight. The owner: "Sidebar should always open scrolled to the top, so banners are always visible and it's consistent."

## Decision

- **The sidebar opens at its top**: the phone's drawer, the desktop rail and the first paint, and a collapsed rail that switch mode shows. A repaint keeps the place. A list shorter than the screen still sits at the bottom, by the thumb.
- **More below fades.** While more of the list follows, its bottom edge fades.
- **A banner lives on the board or in the sidebar, never both.** The usage pause's banner is the board's, and the Hub row says paused. The sidebar's one banner is the update with its Reload.
- **The update is a glass strip pinned over the head of the list**, edge to edge and under the phone's clock. The list scrolls beneath it, and with no update it takes no space. It is absolute in the drawer, never fixed or sticky ([nothing we open puts a fixed box at the top edge of a phone](2026-12-25-1652-nothing-we-open-puts-a-fixed-box-at-the-top-edge-of-a-phone.md)).

The owner picked take C of the prototype `sidebar-banners` (2026-12-25): "Paused should go on the board, sidebar should only have update reloads for now. Banners should pick one or the other".

## Rejected

- **The banner as the list's first row** scrolls away with it.
- **Pinned in the old card's style** takes more room than the strip.
- **A sticky row inside the list** needs no padding to match its height, but Safari takes a sticky box at the top edge for a fixed header and drops its blur under the clock.
