# A test Chrome keeps drawing while the display sleeps

lovek4d/kickflip#2020. Follows [a DevTools call Chrome never answers fails by name](2026-12-22-1444-a-devtools-call-chrome-never-answers-fails-by-name.md).

A page test failed now and then because an evaluate that only awaited animation frames went unanswered for 60 s, in Chromes that went on to pass their next test.

**The cause.** When a Mac's display goes to sleep, Chrome counts every window as covered and about a second later hides its pages, headless too (`displaysDidSleep` in Chromium's `window_occlusion_checker_mac.mm`). A hidden page gets no frames, so a call awaiting one waits until the display wakes. A tab opened after that starts out visible, so the next test passes. The stuck calls in `board/topmost-anchor.test.mjs` began within seconds of such a moment in the Mac's power log:

| Run | Stuck call began | Power log |
|---|---|---|
| 12/22, one of a loop | about 15:07:47 | 15:07:48 display off |
| 12/24, a land | about 01:27:35 | 01:27:35 display off |
| 12/24, its rerun | about 01:30:27 | 01:30:27 dark wake, the display already off |

**Decision.** `startChrome` starts every Chrome with `--disable-backgrounding-occluded-windows`, with which a covered page stays visible and draws. Chromes were run side by side while the display was put to sleep four times, two for each set of flags:

| Started with | Calls left unanswered |
|---|---|
| neither flag | 8 of 8 |
| `ForceMacVSyncTimerForDebugging` | 8 of 8 |
| `--disable-backgrounding-occluded-windows` | 0 of 8 |
| both | 0 of 8 |

The dark wake was not itself reproduced.

**An unanswered call also says what Chrome was doing**, in its own failure, so a land's log holds it: whether the page is visible and focused and answers a call that needs no frame, whether a frame comes now, whether the page's process crashed, Chrome's processes, and its error output with a repeated line once and its count. That tells a page that isn't drawn from one that is stuck. It takes up to 7 s more, on a failure only. It is what showed the pages were hidden.

**Considered.**
- Drawing by a timer in place of the display's clock (`ForceMacVSyncTimerForDebugging`): Chrome's error output, `CVDisplayLinkCreateWithCGDisplay failed`, points at that clock, but Chrome already falls back to a timer by itself, and the flag changed nothing.
- Keeping the display awake while tests run: it would light the owner's screen all night.
- A retry or a longer limit: the frames don't come back until the display wakes.
