# A DevTools call Chrome never answers fails by name

While a change was landing, `board/jank.test.mjs` stood still for over 4 minutes at 0% CPU. `openTab`'s `cdp` waited for an answer with no limit of its own, so only the test's and the file's limits, minutes away, ended such a wait, and neither names the call.

**The cause of that stall** was in the test. The unanswered call was a `Runtime.evaluate` of its `slideOut()`, whose close took the first `animationend` the sheet heard. A close begun while the slide in had a few milliseconds left took the slide in's end, so the sheet closed before it slid out and the awaited `animationstart` never came. The test's helpers now listen for their own slide by its animation's name. The app closes a sheet on a timer and was not affected.

**Decision.** Each call through `openTab`'s `cdp` has 60 s to be answered, then rejects naming its method and parameters: `Chrome did not answer Runtime.evaluate within 60000ms: {"expression":"slideOut()",…}`. The parameters are what tell one evaluate from another. The slowest answer logged over passing runs was about 2.5 s, an evaluate that awaits the page, so a busy host has a wide margin, and 60 s is well under a test's limit. A caller can pass its own limit as the third argument. The render check drives its takes through the same `cdp`, so a take that loads and then never finishes drawing fails instead of hanging.

**Not done.** No retry: a call that goes unanswered fails its test (compare [Headless Chrome runs are retried once, then fail](2026-11-09-2200-headless-chrome-runs-are-retried-once-then-fail.md), which covers only a Chrome that gave no page).
