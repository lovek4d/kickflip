# Every header icon pulses while its tap sends

The owner (12/24): "all the icons on the header should have that effect".

Amends [A card tap logs a sending line, and its button just disables](2026-11-18-2100-a-card-tap-logs-a-sending-line-and-its-button-just-disables.md):
its "The button just disables" still holds for a button with words. Its line in the thread stands.

## Decision

- **A disabled header icon pulses.** One rule in `cards.css` covers every icon in a task's header (Start, Done, Bump's
  arrow, the bell), and a New row's Start, so a new icon gets it by drawing `ui.js` `SENDING`. It keeps its own colour
  and pulses on the board's one clock. With reduced motion it stays fainter and still.
- **A header icon is disabled only while its tap sends.** A header icon that must be unusable for another reason needs
  its own mark, such as `aria-disabled` (a New row's Start already given).
- **The icon is there to pulse.** Bump's arrow shows from the tap, and Unbump's stays until the board answers. The bell
  shows from Notify me, and taken off it stays, its reminder's label with it, until the board answers.
