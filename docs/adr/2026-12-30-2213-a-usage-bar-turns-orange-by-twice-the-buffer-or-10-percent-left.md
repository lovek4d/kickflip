# A usage bar turns orange by twice the buffer left or 10% left, and red at the buffer

lovek4d/kickflip#2212, 2026-12-30. Amends [the sidebar shows the week once it is near the line](2026-11-10-1215-the-sidebar-shows-the-week-once-it-is-near-the-line.md), whose week bar followed the band under the pause line alone, so with no buffer it never showed. The owner: "it should appear when the buffer x2 is reached in the sidebar as well, 10% is the bottom out. same rule for orange, red when it actually reaches the buffer limit", then "Same rules for every usage bar".

## Decision

- **One rule, `toneOf` in `hub/usage.mjs`,** colours every usage bar: Claude's and Codex's, 5 hours and week, in the sidebar and on the hub page.
- **Orange from twice the buffer left or 10% left, whichever comes first.** Red at the pause line.
- **With no buffer (100),** orange from 90% used and red at 100%.
- **A stale reading stays grey,** and a window that has reset is plain.
- **The sidebar always shows the 5-hour bars.** A product's week bar shows there once its tone is orange or red, Codex's as Claude's. The hub page shows every window always.

| Buffer | Orange from | Red at |
|---|---|---|
| None | 90% used | 100% |
| 5% | 90% used | 95% |
| 10% | 80% used | 90% |
| 20% | 60% used | 80% |

## The bars are apart from the near band

The gate's **near** band (`nearFrom`, twice the buffer under the line) cuts parallel tasks and shows its banner, and keeps its own start: with no buffer nothing is cut and no banner shows, though the bars turn orange.

## The gate sends no week tone

The sidebar reads the week window's own `tone`, so the gate has no `week` field to work out the same thing a second time.

Amended by [every number on the hub page can be typed, and the pause line goes down to 1](2026-12-31-1127-every-number-on-the-hub-page-can-be-typed-and-the-pause-line-goes-down-to-1.md): neither orange nor the near band starts sooner than halfway to the line.
