# Every corner takes a named radius step

lovek4d/kickflip#2124. The stylesheets wrote each corner by hand, in about 18 sizes from 2 to 30px, often several for the same kind of thing: a card was 9, 10 or 12px, and a button 7, 8, 10 or 15px or a pill. The owner compared three sets on the board's own pieces and picked the rounder one: "I guess it is a phone app first. Maybe can explore a more specific desktop mode down the line but this looks good to me."

## Decision

The steps are in `shared/colors.css`'s `:root`, which the board, the hub, the sign-in page, prototypes, visuals and the starter page all load.

| Step | Value | What takes it |
|---|---|---|
| `--radius-s` | 8px | labels, inline code, keys, tooltips |
| `--radius-m` | 12px | buttons, text boxes, icon tiles, code blocks, small boxes |
| `--radius-l` | 16px | cards, rows, menus, a segmented control, a question's options |
| `--radius-xl` | 22px | sheets and dialogs |
| `--radius-pill` | 999px | pills, counts, one-row floating bars |
| `--radius-round` | 50% | circles |
| `--radius-none` | 0 | a piece that clears a corner it would inherit |

- **The kind of thing picks the step,** not its size, so every button matches every other.
- **A piece that hugs a rounder box's corner** is that box's step less the gap between them, such as `calc(var(--radius-l) - 4px)` for a menu's row. It isn't a step of its own.
- **A chip whose words can wrap takes `--radius-l`.** On one line it is a capsule all the same, and on more its corners stay clear of its words, where a pill's would cut across them.
- **The prototype viewer's switcher takes `--radius-xl`,** since it stands two or three rows tall. A pill's corners grow with its height and crowded its letters.
- **Left as they are:** progress bars and small marks, at 1 to 3px, and the scrollbar's thumb, which has the browser's shape.
- **A bare `select` takes the text box rule,** so it matches the boxes beside it, at its own width.
- `shared/radius.test.mjs` refuses any other radius, a step defined in another file, and a radius set in script.

## Consequences

- A set of its own for desktop would be one media query over the steps. None exists, and there is no switch for it.
- The starter page also takes `colors.css`'s scrollbars and its buttons' no-select rule. Its own colors still win.

## Considered

- **Steps at 6, 8, 10 and 16px,** nearest to what was there, and **2, 4, 6 and 10px,** tighter. The owner chose the rounder set.
- **A `shared/radius.css`.** Each page would need another link, and the hub another open route, for a few lines.
