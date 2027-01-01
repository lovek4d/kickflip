# The sidebar is one card per board, each its icon, title and status

Amended by [the hub stays at the sidebar's top, over Pages, the boards and New](2026-12-31-1843-the-hub-stays-at-the-sidebars-top.md): the foot is gone, usage always shows, Pages come first and New last, no card has a red border, and a live status ends with a number.

Status: accepted (owner, 12/31, lovek4d/kickflip#2287). Amends [the Hub row is one word, and Host load says the rest](2026-12-30-1812-the-hub-row-is-one-word-and-host-load-says-the-rest.md), [every live status ends with its duration](2026-12-17-1910-every-live-status-ends-with-its-duration.md), [a board's row says only working, thinking or idle](2026-12-22-0520-a-boards-row-says-only-working-thinking-or-idle.md), [the usage limit pauses the orchestrator, and the buffer pauses only the agents](2026-12-25-1145-the-usage-limit-pauses-the-orchestrator-and-the-buffer-only-the-agents.md), [the sidebar shows Claude and Codex usage under Hub](2026-11-01-1338-the-sidebar-shows-claude-and-codex-usage-under-hub.md), [New board is the clone, and the board opens after it](2026-12-08-0200-new-board-is-the-clone-and-the-board-opens-after-it.md), [the context percent is of the model's whole window](2026-12-14-1810-the-context-percent-is-of-the-models-whole-window.md) and the sidebar's and switch mode's parts of [rules for the hub's folders, sidebar and sheets](2026-12-25-1601-rules-for-the-hubs-folders-sidebar-and-sheets.md).

A board's row had grown to a status with its duration, a chip per lane and a context percent, over usage bars that always showed. A phone held few boards before it scrolled. The owner: "don't need so much signal on the sidebar", then "each card should simply be icon, title, status", and "Action needed should just be a number badge top right, not replacing status".

- **Every board and page is the same card**, one across: its icon at the left, its title, and one status under it. Nothing else is on it: no lane counts, context percent, duration, reset time or clone bar. The board and its Orchestrator panel say those.
- **One status at a time**, a fault first. Red: down, not listening, failed to start, retrying…. Orange: working, cloning 40%, starting, writing lesson 1. Blue: thinking. Green: a course's lessons. Grey: waking up, waiting, paused, asleep, idle, stopped, stalled. A page with nothing to say has none.
- **Down is a board's word too**, while its server is down. Its row kept its last word in grey.
- **Action needed is a red number** at the card's top right, beside whatever the status says, and none at zero. A red border is a fault's alone.
- **No card moves as its status changes.** Boards come first in their own order, then the ones starting, then Pages.
- **The foot stays put while the list scrolls**: the notices, usage, then Hub and New, which opens a board or a course.
- **Usage shows only near its line**, a bar for each window that is orange or red. The Hub page shows the rest.
- **The Hub card says a word only when something is wrong**: down, notifications off or blocked, degraded, busy or paused. The word opens Host load, and the notifications' one opens Devices. While the hub is healthy, Host load opens from the Machine row in the Hub page's Health.
- **A switch key shows at the card's right end**, under the badge, and its hint lies over the foot, so no card moves as switch mode starts or ends.

Considered: the same cards two across, which fit more boards but made long titles tall; busy boards on top with quiet ones as tiles, which moved boards as their state changed; a coloured dot or names alone, which the owner found too simple.
