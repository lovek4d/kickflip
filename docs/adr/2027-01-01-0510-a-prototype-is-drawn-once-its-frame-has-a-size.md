# A prototype is drawn once its frame has a size

Status: accepted (lovek4d/kickflip#2324)

Amends [a prototype's options are one page](2026-12-31-2340-a-prototypes-options-are-one-page.md).

## Context

The stage is a frame the viewer adds to its page. It could run the design before the page around it had laid the frame out, so the window was 0 by 0. A design that measured itself as it drew read 0, and one that set a scroll position set nothing. It happened in 6 of 30 loads measured in headless Chrome.

Waiting for the window's `resize` event is not enough. With six Chromes running, some frames got their size and fired no `resize`, so a stage waiting for one drew nothing. Others had a size before the design's styles were laid out, so nothing could scroll.

## Decision

The kit draws nothing until a `ResizeObserver` on the stage's document reports a window with a width and a height, since it reports after layout. This covers the one page of the options and a file per option alike. A switch asked for meanwhile counts, so the first draw shows it.

A design therefore needs no wait of its own. A frame that is never given a size draws nothing, which nobody sees.

## Considered

- **Each design waiting for its size.** Every planner would have to know to, and the fault shows only now and then.
- **A wait in the test alone.** It would pass the test and leave real prototypes reading 0.
