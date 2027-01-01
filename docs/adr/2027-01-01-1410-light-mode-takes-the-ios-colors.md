# Light mode takes iOS's colors, and dark mode has its own

Light and dark mode take their green, blue and red from different sets, in `shared/colors.css`:

| | Light | Dark |
|---|---|---|
| `--ok` | #106d23 | #3ccf7f |
| `--accent` | #0067ee | #68bbff |
| `--accent-soft` | #ecf4fe | #0e1621 |
| `--bad` | #c1000e | #ff6051 |

The two oranges and the purples stay. This replaces the reds of [Orange is the kickflip icon orange](2026-12-09-0900-orange-is-the-kickflip-icon-orange-and-red-is-crimson.md) and the blues and bubble tints of [One human blue](2026-11-03-1627-one-human-blue.md).

The owner picked each color from prototypes on the board's own parts: "iOS colors for light mode are good, blue needs to be closer to warm or current on dark (ios harsh on dark, low contrast)", and iOS's red in both. They allowed a different set for each mode. Dark's red is now one small step lighter than iOS's: "Red dark mode is a bit dark". Dark's green is the one it had. Its blue sits between iOS's hue and the old one, two small steps lighter than first picked: "New blue is just a touch too dark".

- **Small text passes.** Each state color reads at 4.5:1 or better on a card, on the page ground and in the owner's bubble, and each label on its fill. Light orange is the one exception: 3.1 on a card and 2.8 on the other two. `shared/colors.test.mjs` computes it from `shared/colors.css`.
- **The label on a fill.** `--on-accent` is white in light and near-black in dark, on a fill of any state color: white reads 3.0 on dark's red, 2.1 on its blue and 2.0 on its green. That covers solid tiles, the Hub's count badge and a failed upload's words. The sidebar Hub tile's slate says no state and keeps white.
- **The selected grey.** On it light's blue, dark's red and purple in both themes read under 4.5:1, so each takes a step: #0057c9, #ff6b61, and purple's #7a48d6 in light and #b084f9 in dark. Light's green and red pass as they are.
- **Dark green is close to the orange for color-blind eyes.** Their lowest difference over full color, protan, deutan and tritan (CIEDE2000) is 7, where under about 10 is hard to tell at a dot's size. The owner chose it knowing that.
- **So is dark red, less so.** Measured the same way, it is 8.7 from the orange.

Considered for dark: iOS's blue (5.4 on a card, but harsh to the owner's eye), and the greens Lime, Mint and Pine, each further from the orange than the one kept.
