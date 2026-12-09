# Dead routes, commands and pages go rather than wait for a caller

A dead code audit of the repo found routes, commands, a page and CSS that nothing calls: no page, CLI doc, brief, SKILL.md or hook names them, and only their own tests reach them. The owner chose to remove the likely-dead ones with the sure ones, in one change.

- **Routes.** `POST /_hub/push/flush` (the settings page lost its Send now; the queue still flushes on its schedule), `POST /api/hide` (a withdrawn ask hides its event itself, through `cards.mjs setHidden`), `GET /api/links` (the page reads links from `/api/board`) and `GET /api/plan` (the alias kept for pages loaded before `/api/notes`).
- **Commands, with their MCP tools and usage lines.** `integrations` (the Hub page reads the same rows from `/_hub/api/hub`), `reviewers remove` (Board settings' Save removes reviewers through the server), `item unbump` (the owner's Unbump is the `card-unbump` tap), `review digest` and `review due` (the hub calls `reviewDue` and `digestSends` in-process; their tests now call them as the hub does), and `report timing` with `board/timing.mjs`, which only it read.
- **A page.** `progress-review.html` and `.js`, which nothing linked.
- **CSS and icons.** `.btns` in the board pane's wrap rule, the `spinner` icon shape with `.it-spinner` and `@keyframes it-spin`, and the purple icon colour with `.it-purple`: no caller draws them. Purple stays the colour priority's merged colour on PR badges and phase words, which draw it without the icon helper.
- **Shipped test helpers.** The package's `files` leaves out the test-only helpers no product file imports.

Kept: `artifact add` ([visuals are visuals again, and publish goes](2026-12-09-0341-visuals-are-visuals-again-and-publish-goes.md)), the `store.mjs` barrel's re-exports, and test seams.

A removal is a two-way door: each one is a revert away. What it rules out is keeping an entry point alive for a caller nobody has named.
