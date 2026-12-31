# An endless animation states its start and its end

## Context

Keyframes that leave out their start or end take them from what the element shows. WebKit appears to work those out again when a hidden element is shown, from the value the animation had reached at that moment. The sidebar's drawer is hidden and shown on a phone, so from its second opening its logo and its rows' dots often pulsed from faint to faint, which looked stuck. In an iOS 26 simulator it happened in about 4 of 10 openings; with both ends stated, in none of 40. Chrome was not seen to do it.

## Decision

An endless animation's keyframes state every property they move at both `0%` and `100%`, with the element's own value at rest. A spinner does the same with its turn. `shared/endless-animations.test.mjs` reads the stylesheets and fails one that leaves an end out, and it reads the `animation` shorthand only, so `animation-iteration-count: infinite` is refused.

`reader-pulse` was `pulse` under a second name, so the dots that took it take `pulse`, on the same one clock ([A progress bar pulses one step at a time](2026-11-06-0038-a-progress-bar-pulses-one-step-at-a-time.md)).

A control dimmed at rest, such as a rate-limited PR's badge, pulses from full strength while a tap on it is on its way, since one set of keyframes states one value.

## Consequences

A new pulse writes its resting value into its keyframes, and changes them when that value changes. The check reads text, so it can't tell that the stated value is the element's own.
