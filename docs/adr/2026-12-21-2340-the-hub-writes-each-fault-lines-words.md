# The hub writes each fault line's words

Superseded in part by [Exit stops the orchestrator, and the next wait starts a new one](2026-12-24-2120-exit-stops-the-orchestrator-and-the-next-wait-starts-a-new-one.md): the page names Exit, not Restart, on a fault that carries `exit`.

lovek4d/kickflip#1848. [A red line per hub fault tops every board](2026-12-21-1453-a-red-line-per-hub-fault-tops-every-board.md) had the page turn each fault's kind into its line. A page left open while the hub updates runs older code than the hub, so a new kind had no words there and the page threw while drawing the lines, just when a fault stood.

- **Each fault carries `words`**: its line's bold head, what it says, and its tap, written by `hub/faults.mjs` `hubFaults` as plain text the page escapes.
- **The page draws them whatever the kind.** What depends on the page stays there, read from stored fields: how long the fault has stood (`since`), and on the board a fault is about, Restart named in place of the button (`route`).
- **The other fields stay on each fault**, since a page open since before this reads them.
- **A fault with no words draws nothing.** A hub not yet restarted onto the code of the page it serves, or a sidebar a device stored, has none; the lines return with the next sidebar from the current hub.
