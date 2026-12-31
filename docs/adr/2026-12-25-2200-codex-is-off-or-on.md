# Codex is Off or On

Status: accepted. Superseded in part by [upgrades from before 0.34.0 go](2026-12-31-2002-upgrades-from-before-0-34-0-go.md):
`kickflip codex-share` is gone, the Hub page sets it, and `auto` and `always` are no longer read.

The Codex setting had Off, Auto and Always on. Always on was said to pause work when Codex ran out, but the code that
picks who builds had no case for it: past the pause line it handed the build to Claude, as Auto did. The owner took it
away.

- The setting is Off or On. On reads "Uses Codex for builders while usage is available": past the pause line, builds go
  to Claude. Grills, readers, prototypes and visuals stay on Claude.
- A stored `auto` or `always` is On. The hub's `codex-share-on` migration stores it so, and an import stores a carried
  one so. Unset means On while Codex is usable.
- `kickflip codex-share` takes `off` or `on`, and refuses the two old words.

This replaces, in [work pauses at the pause line](2026-11-01-1710-work-pauses-at-the-pause-line.md), that out of usage
Always on still pauses Codex work until a usage-reset check succeeds.
