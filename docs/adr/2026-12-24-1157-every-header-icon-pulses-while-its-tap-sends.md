# Every header icon pulses while its tap sends

The owner (12/24): "all the icons on the header should have that effect".

Amends [A card tap logs a sending line, and its button just disables](2026-11-18-2100-a-card-tap-logs-a-sending-line-and-its-button-just-disables.md):
its "The button just disables" still holds for a button with words. Its line in the thread stands.

Amended by [A tap moves its task at once and pulses until it's saved](2026-12-26-1130-a-tap-moves-its-task-at-once-and-pulses-until-its-saved.md):
the same rule and clock cover a task's lane icon, its chips and its PR badges, and a mark is red while its send retries.
Bump's arrow and the bell are no longer disabled while they send, since a tap on one takes it back. A New row's Start still is.

## Decision

- **A disabled header icon pulses.** One rule in `cards.css` covers every icon in a task's header (Start, Done, Bump's
  arrow, the bell), and a New row's Start, so a new icon gets it by drawing `ui.js` `SENDING`. It keeps its own colour
  and pulses on the board's one clock. With reduced motion it stays fainter and still.
- **A header icon is disabled only while its tap sends.** A header icon that must be unusable for another reason needs
  its own mark, such as `aria-disabled` (a New row's Start already given).
- **The icon is there to pulse.** Bump's arrow shows from the tap, and Unbump's stays until the board answers. The bell
  shows from Notify me, and taken off it stays, its reminder's label with it, until the board answers.
