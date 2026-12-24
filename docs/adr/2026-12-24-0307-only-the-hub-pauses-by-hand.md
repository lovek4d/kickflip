# Only the hub pauses by hand

Status: accepted (lovek4d/kickflip#1971). Supersedes the Pause board half of [Pause board and Pause hub pause new work by hand](2026-11-05-1849-pause-board-and-pause-hub-pause-new-work-by-hand.md). Amends [the board menu holds Settings, Repo review and Pause](2026-11-17-1800-the-board-menu-holds-settings-repo-review-and-pause.md), [a paused board shows the hub's pause banner](2026-11-12-0005-a-paused-board-shows-the-hubs-pause-banner-and-its-header-stays-plain.md), [server tests turn intake off, and a pause marks the board at once](2026-11-09-1000-server-tests-turn-intake-off-and-a-pause-marks-the-board-at-once.md), [snooze and Keep awake share one duration picker](2026-11-02-1402-snooze-and-keep-awake-share-one-duration-picker.md), [a card pause stops its builder at its next stopping point](2026-11-09-1300-a-card-pause-stops-its-builder-at-its-next-stopping-point.md), [models and land tests are hub settings only](2026-11-18-0800-models-and-land-tests-are-hub-settings-only.md) and [a board restarts from its menu](2026-12-18-1250-a-board-restarts-from-its-menu.md).

The owner (12/24): "I'm also thinking we get rid of the pause button. Let's just clean out pause for the time being. We have the hub level pause if we want."

## Decision

- **A board has no pause of its own.** The board menu's Pause / Resume row and its sheet, Pause board in Board Settings, `POST /api/pause`, board.json's `paused_until` and the gate's `manual: 'board'` are gone. An older record that names Pause board as one of the pauses reads as Pause hub and the usage pause.
- **The menu row goes whole.** It also showed a hub or usage pause, greyed out. The banner at the top of the board says that pause and holds the button that ends it.
- **The gate is the hub's alone.** `readUsageGate` takes no board, so every board, the watcher and the hook read one answer.
- **What stays:** Pause hub, the usage pause at the pause line, Keep going, and a task's own pause and block. Pause hub's `paused_until` in settings.json and its `usage-resumed {window: "manual"}` are unchanged, and `manual` still reads `hub` in the gate and the watcher's line.
- **A paused board runs again.** The board migration `drop-board-pause` takes `paused_until` out of board.json as the server starts, ahead of its first pass, which starts what the pause held as it would after a Resume. A build the pause stopped has a cleared cause, so it resumes by the same pass.
- **Old thread lines draw as written.** "Paused: board paused" is stored text, which nothing reads for meaning.

## Considered

- **Sending `usage-resumed` from the migration**, as Resume did. It is a record that wakes no session, and the watcher reads the gate itself, so it would change nothing.
