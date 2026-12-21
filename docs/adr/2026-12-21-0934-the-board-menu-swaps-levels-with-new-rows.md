# The board menu swaps levels with new rows

The board menu's Show row and its back row swap the menu's contents inside their own click. `setHTML` patches in place, matching an unkeyed element by its tag and place, so the tapped back button became the Active waits button while the click was still being dispatched. The later listeners on the menu read `ev.target`, saw a Waits row and opened the Waits sheet.

The swap empties the menu before drawing the other level, so the tapped button leaves the page as it was tapped and no later listener reads it as another row. It holds whatever order the menu's listeners were added in. Repaints of the level already shown still patch in place, keeping focus.
