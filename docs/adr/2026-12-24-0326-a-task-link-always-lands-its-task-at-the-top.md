# A task link always lands its task at the top of the screen

The owner: "clicking a ticket link should focus it even if it is already on screen, and scroll to where it would normally (which should always be with the header at the top of the screen)". A link to a task whose title was already showing did not move the page, so it looked like nothing had happened.

- **Every link lands.** `land` (app-core.js) brings the task's title row to the top whether or not it is on screen, and a New task's row too. This supersedes the on-screen test of [A topic pill tap keeps the page scroll](2026-11-12-0000-a-topic-pill-tap-keeps-the-page-scroll.md). A tap on a task's own title still opens it where it is, as does the "…" menu's Add reviewer, which is no link.
- **The last tasks.** A task near the end lands as high as the page goes: [No room is added under the lanes](2026-12-24-1714-no-room-is-added-under-the-lanes.md).
- **No scroll to the text box.** The `&reply` suffix and the focus it asked for are gone: a push, a task's Start and Done links and the prototype page's way back all land on the title. An old address that still ends `&reply` does the same, as the key reads as nothing. After a notification the owner may have to scroll down to the newest message and the box.
- **The second run on load leaves a moved page alone.** The saved copy lands the task and the first load runs the same link again. With no on-screen test to stop it, it would pull back a page the owner had scrolled, so it runs only when they have neither scrolled nor pressed since the copy's landing (`B.ownerMoves`).
