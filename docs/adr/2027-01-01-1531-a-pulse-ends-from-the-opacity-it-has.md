# A pulse ends from the opacity it has

lovek4d/kickflip#2337. The owner (01/01): "Any pulsing icons should finish their pulse to full opacity when settled, and follow the pulse to 0 opacity if removed".

Amends the one clock of [A progress bar pulses one step at a time](2026-11-06-0038-a-progress-bar-pulses-one-step-at-a-time.md), which said how a pulse beats and not how it ends. The clock moved with it, from `ui-progress-bar.js` to `ui-pulses.js`.

## Context

A pulse is a CSS animation on a class. A redraw took the class or the whole icon away, so the icon jumped to full, or vanished, from wherever the beat was. The owner saw two endings: to finish the beat it is in, up to 1.4 s, or the short way. They picked **the short way**.

## Decision

- **It settles:** it turns at once and goes to full, 0.7 s from the pulse's floor and less from nearer.
- **It's removed:** it goes to nothing, 0.7 s from full and less from lower. It keeps its space until then, and the row closes once.
- **Color and shape change at once.** They are the news: a task that went through and still showed red would say something false.
- **A line that goes fades whole,** its words with its dot. Where the line has other words now, the dot alone fades before them. When more than a line goes, such as a message, a card, a sheet or a page, nothing plays.
- **One that pulses again** before its ending is over joins the beat from the opacity it has, in 0.35 s, and takes the place of the copy still fading.
- **A bar's step** fades its fill, as its pulse does, and the next step stays empty until it is full. A strip that leaves keeps its own way out.
- **Nothing plays that nobody was watching:** a change while the page is hidden, or in the 3 seconds after it comes back or the hub's stream opens again, which is when the host's answer says what happened meanwhile. Nor does one that is off the screen, where its closing would move what is being read.
- **Reduced motion** has no pulse, so no ending.

Spinners, the New button's ring and the sign-in page's boxes aren't in it: a spinner has no opacity to finish, the ring is an invitation and no state, and the boxes are on a page that leaves whole.

## How it survives a redraw

`ui-pulses.js` notes each pulse as it starts, and a `MutationObserver` on the document, on only while something pulses or ends, compares after each change. It was checked in Chrome that the observer runs in the frame of the change, before it paints, while `animationcancel` comes a frame later, once the icon has shown at full.

The clock gives the opacity an icon had, so none is stored. An icon drawn anew is the same one when it is of the same kind at the same place. What is removed leaves a copy, `.fading`, that takes no tap and answers to no name the page looks for.

`setHTML` lifts those copies out before it patches and puts them back after. It also matches a line with a pulse by when it started, as it does a control by its data, so a line that goes is never patched into its neighbour.

## Consequences

A new pulse's keyframes go in `PULSES` with their floor. A new kind of icon that a redraw replaces, rather than patches, goes in `KINDS`, or its pulse fades out beside the new one.
