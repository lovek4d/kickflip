# The pause banner is red for work paused and orange for reducing

Superseded in part by [the usage limit pauses the orchestrator, and the buffer pauses only the agents](2026-12-25-1145-the-usage-limit-pauses-the-orchestrator-and-the-buffer-only-the-agents.md): work paused is grey.

The owner (12/04): "work paused should get a red icon, and orange icon for reducing parallel impl". Shown a prototype, they picked red and orange icons with a matching tint, and kept the logo's paused dot grey.

## Decision

On the hub's pause banner (`HubUI.pauseBanner`), which a board shows too:

- **Work paused** (the usage pause and Pause hub) draws a red icon, border and background.
- **Reducing parallel tasks** (near the line) draws them orange, the plain `.hold-banner`.
- **The keep-going banners** stay red. They differ from work paused by their gauge icon and their words.

This narrows [waiting and paused read gray](2026-11-05-1200-waiting-and-paused-read-gray.md) and the gray banner of [Pause board and Pause hub pause new work by hand](2026-11-05-1849-pause-board-and-pause-hub-pause-new-work-by-hand.md): the card and thread lines, the header, the sidebar's rows and the logo's dot stay gray while paused.

Considered:
- colouring the icon alone and leaving the banner's panel plain. The owner picked the tint.
- turning the logo's paused dot red with the banner. The owner kept it gray.
