# Only the pill changes which prototype you see

Status: accepted (lovek4d/kickflip#2268). Supersedes in part [the prototype selector is a pill you can drag](2026-12-24-1205-the-prototype-selector-is-a-pill-you-can-drag.md) and [prototypes have their own button and a full-bleed viewer](2026-11-07-0300-prototypes-have-their-own-button-and-viewer.md) (switching).

A sideways swipe on a prototype, or ← or →, moved to the next design. A design with swipes or arrow keys of its own got in a fight with that. The owner: "Drop swipe logic for changing between prototypes, only tapping the floating button should navigate".

## Decision

- **A tap on one of the pill's letters is the one way to another design.** The keyboard reaches the letters as it does every button on the pill.
- **A swipe and ←/→ are the design's own.** Neither the viewer nor its stage listens for them, so the stage sends the viewer no step, only its pull down.
- **The other gestures stand:** a pull down closes the sheet, the pill drags, the sidebar opens from the left edge, and the picture viewer steps through pictures by a swipe or the arrows.

## Consequences

- A design with swipes or arrow keys of its own has nothing around it that also acts on them.

Considered: keeping ←/→ for the desktop, which a design's own arrow keys would still fight, and the owner named the button alone.
