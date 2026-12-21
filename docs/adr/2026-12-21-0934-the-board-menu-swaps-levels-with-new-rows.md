# The board menu swaps levels with new rows

The board menu's Show row and its back row swap the menu's contents inside their own click. `setHTML` patches in place, matching an unkeyed element by its tag and place, so the tapped back button became the Active waits button while the click was still being dispatched. The later listeners on the menu read `ev.target`, saw a Waits row and opened the Waits sheet.

So the swap draws the other level with new rows: the tapped button leaves the page as it was tapped and no later listener reads it as another row, whatever order the menu's listeners were added in. The menu first did this itself, emptying before the draw; `setHTML` now does it for every region ([a repaint never turns one control into another](2026-12-21-1535-a-repaint-never-turns-one-control-into-another.md)). Repaints of the level already shown still patch in place, keeping focus.
