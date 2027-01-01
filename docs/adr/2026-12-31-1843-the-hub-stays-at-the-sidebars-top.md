# The hub stays at the sidebar's top, over Pages, the boards and New

Status: accepted (owner, 12/31, lovek4d/kickflip#2299). Amends [the sidebar is one card per board, each its icon, title and status](2026-12-31-1640-the-sidebar-is-one-card-per-board.md) on the foot, usage, the order, the red border and the status' number, [a banner lives on the board or in the sidebar](2026-12-26-0200-a-banner-lives-on-the-board-or-in-the-sidebar.md) on where the sidebar opens and where the update strip lies, [the sidebar shows the week once it is near the line](2026-11-10-1215-the-sidebar-shows-the-week-once-it-is-near-the-line.md), and [nothing we open puts a fixed box at the top edge of a phone](2026-12-25-1652-nothing-we-open-puts-a-fixed-box-at-the-top-edge-of-a-phone.md), which the new top keeps to.

Amended by [the Hub at the sidebar's top is a filled panel](2026-12-31-2007-the-hub-at-the-sidebars-top-is-a-filled-panel.md): the Hub and usage are on a panel, not in a card.

The one-card sidebar had put the Hub, usage and New in a foot, and marked the selected board with a border thicker at its left. The owner: "the hub part becomes a fixed top part and the boards just live in a scrollable view below that with the new button being the last board", and "show usage always".

- **The top never scrolls away**: the update strip, the notice, then the Hub's row and usage, on a filled panel. It is a plain box in the drawer, never fixed or sticky, so Safari keeps its blur under a phone's clock.
- **Usage always shows**, a line for each window with its bar, percent and reset time: Claude's 5 hours and week, and Codex's while it has a reading. A window with no reading says so.
- **Below it scroll Pages, then the boards, then New**, the last card. The boards have a heading only under Pages. Nothing is fixed at the bottom.
- **The selected card is filled grey** with no border of its own, and so is the Hub's row. No status is a fill, so it reads as none. The words on it take colours of their own, each at 4.5:1 or better on that grey (`shared/colors.css`).
- **A fault is its red status alone.** No card has a red border.
- **A live status ends with a number**, as in "working (3)": the agents running, the tasks and questions being thought about, or the waits nobody has taken up. It is the shown status' own, a field beside the word and never part of it. Idle, paused, asleep, down and not listening count nothing, so they have none, and neither has a board on older code.
- **The list starts at its end** the first time the sidebar shows after the app opens, so the last boards and New are by the thumb. After that it keeps its place while the app stays open, through a closed drawer, another board and a reload (`sessionStorage`).
- **A list that fits sits at the sidebar's bottom**, Pages, the boards and New together in their order, with the empty space between them and the Hub's card. The owner: "Didn't want the boards top weighted, keep them towards the bottom of the sidebar. Only the hub stays at the top". It has no place to keep, so once it grows, or its window shrinks, until it scrolls, it starts at its end.
- **A repaint never moves the cards.** The place is kept from the list's own start, so a strip or notice that comes or goes above leaves them where they were on screen.
- **A window so short that the top would take over half of it**, such as a phone on its side, scrolls the whole sidebar as one.
- **Switch mode's hint lies over usage**, which always shows and has no key.

## Considered

For the selected card: an even ring, only the selected one drawn as a card, and a mark on its icon. The icon's mark is in the board's own colour, so an orange board could read as working. For Pages: after the boards, which shows 9 boards on a phone before it scrolls where this shows 6.

## Consequences

Always showing usage costs a phone about two boards. A phone's real clock inset, and how the list bounces under the top, show only on the device.
