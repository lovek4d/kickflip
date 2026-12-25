# Sheets stack, and only a sheet replaces one that opened by itself

Status: accepted (lovek4d/kickflip#2045, 12/25). Amends [a sheet stacks only from a tap inside another](2026-11-24-0300-a-sheet-stacks-only-from-a-tap-inside-another.md), dropping its one-root rule: where the tap landed no longer matters, and `BoardUI.opening` and `BoardUI.tappedIn` are gone.

A questions link now leaves the reader open beneath the questions sheet, where [a sheet opened from another stacks on it](2026-11-17-0306-a-sheet-opened-from-another-stacks-on-it.md) and [a topic in the questions pane closes the overlays over it](2026-11-12-2359-a-topic-in-the-questions-pane-closes-the-overlays-over-it.md) had it take the reader's place.

The owner: "opening a modal should not dismiss the sheet behind it. only sheets dismiss sheets. in fact maybe sheets should be stacking, only dismissing when it was an auto opened sheet. auto open only happens when the current sheet is auto opened, or empty".

Anything opened from the board itself closed the sheet beside it in the desktop pane, unless the tap was inside that sheet. Only a modal opened `centred` was spared, so New task, the links and the waits sheets closed what the owner was reading.

## Decision

Two kinds of dialog stand in the stack: a **sheet** (`.reader-sheet`: the reader, the questions sheet, a build) and a **modal** (every other).

- **What the owner opens stacks** on what they had open, wherever the tap was. Closing it shows the one beneath as it was. A tapped push and a link that names a task or question are the owner's own opens.
- **A sheet takes the place of one that opened by itself**, whoever opens the sheet. A modal replaces nothing, so it opens over an auto-opened sheet too.
- **The board opens a sheet by itself only while the owner has nothing open** (`BoardUI.anchored`), a modal included. Otherwise it does nothing.
- **Opening what is already open moves it to the top**, with no second copy: a sheet in the stack, and a page the reader holds beneath the one it shows.
- **A sheet opened over a modal shows modal**, so it is not left under it, and is a pane sheet again once the modal goes.
- **`centred` only says where a modal stands**: the sheets beneath it in the pane show no strip for it.

The cost: several sheets opened in a row close one by one.
