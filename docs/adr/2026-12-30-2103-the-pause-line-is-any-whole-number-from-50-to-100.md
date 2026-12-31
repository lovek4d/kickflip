# The pause line is any whole number from 50 to 100

lovek4d/kickflip#2191, 2026-12-30. Amends [work pauses at the pause line](2026-11-01-1710-work-pauses-at-the-pause-line.md), which set it in steps of 5. The owner: "allow setting usage limit buffer to a specific integer value by typing in the field".

## Decision

- **`pauseAt` is any whole number from 50 to 100**, in the CLI, the server and the gate (`validPauseAt`). 97 leaves a 3% buffer. 100 is still Off.
- **The number between − and + is a box to type in**, on Pause work at alone. Tapping it selects it, and Enter or leaving it saves. Esc, an empty box, a fraction or a number out of range saves nothing and brings the saved one back, the last three saying why as a refused change does.
- **− and + go to the next multiple of 5**, so from 93 they go to 90 or 95.
- **The page holds its redraw while the box is typed in**, so a refresh never replaces the number. It redraws after the owner leaves, once a press under way has ended, so the tap that left the box still lands.
- **The box posts through the stepper's form**, by a hidden button of its own, so a typed number is sent, shown and refused as a tapped one is.

## Considered

- **A draft of the half-typed number.** It is saved as the box is left, so only a reload while typing loses it, and that is three digits at most.
- **Redrawing round the box.** A browser blurs a focused field it takes out of the page, which would save it half typed.

Amended by [every number on the hub page can be typed, and the pause line goes down to 1](2026-12-31-1127-every-number-on-the-hub-page-can-be-typed-and-the-pause-line-goes-down-to-1.md): the line goes down to 1, a step stops at the lowest and highest, and the other numbers have the box too.
