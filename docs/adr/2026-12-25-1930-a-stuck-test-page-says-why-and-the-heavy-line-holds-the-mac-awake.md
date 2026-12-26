# A stuck test page says why, and the heavy line holds the Mac awake

lovek4d/kickflip#2102. Follows [a test Chrome keeps drawing while the display sleeps](2026-12-25-0240-a-test-chrome-keeps-drawing-while-the-display-sleeps.md).

Page tests still failed now and then with **"Chrome did not answer"**, after a covered page was kept drawing: the page
answered nothing at all, with every Chrome process idle. **The cause isn't proven.** Both pages of one run, and an
earlier failure, stopped within seconds of the power log's "Entering DarkWake state due to 'Idle Sleep'". Keep awake's
`caffeinate -s` stops the Mac sleeping but not this half-asleep state. Other such moments passed with tests running,
and one failure had none near it.

## Decision

- **Whoever holds the heavy line holds the Mac awake** ([One heavy job runs at a time on the
  host](2026-12-24-0130-one-heavy-job-runs-at-a-time-on-the-host.md)): `caffeinate -i -w <its pid>` from the moment it
  takes the turn until it ends. Every land, benchmark, big build and `turn` command is covered in one place. A waiting
  entry holds nothing, and neither does a change's own test files, which take no turn. Only `-i`: the screen may still
  go dark, and stopping sleep with the lid shut stays Keep awake's choice. Keep awake is left as it is, on AC only,
  since `-i` holds on battery too. macOS only.
- **An unanswered call records more**, so the next one can give the cause: when it was sent; whether the page's socket
  is open; whether the page answers on a second connection; whether the browser answers and a new tab, in a window of
  its own, answers and draws; a one-second `sample` of the renderers' and the GPU process's main and compositor threads;
  and the power log's display and sleep lines from two minutes before. Each has its own limit and answers with how it
  failed. `sample` needs no password on Chrome's helpers. Chrome doesn't say which renderer a page is in, so each is
  sampled.
- **A closed connection fails at once, by name**, rather than as a call unanswered 60 s later. One the test's own
  `close` or `stop` closes is left alone.
- **A wait inside a page ends by time** (`shared/page-wait.mjs`), 30 s, not after a count of frames: 1800 frames
  outlast the call's 60 s on a host drawing fewer than 30 a second, so a condition that never came true read as a
  Chrome that had stopped answering.

No retry and no longer limit.

## What to watch

The next "Chrome did not answer" is read against the new lines. One that began as the Mac entered DarkWake means the
hold isn't enough.
