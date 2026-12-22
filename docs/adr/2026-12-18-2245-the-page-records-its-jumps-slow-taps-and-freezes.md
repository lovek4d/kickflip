# The page records its jumps, slow taps and freezes

Status: accepted, 2026-12-18 (#1752)

## Context

When the board feels janky on a phone, all there is to go on is the owner's description. The browsers report some of
it, and not the same parts: Safari has Event Timing for slow taps and no Long Animation Frames, and no browser tells a
page that its scroll stuttered, since scrolling often runs apart from the page's code.

## Decision

- **Three kinds are recorded** (`board/public/jank.js`): a jump, the page or a part of it scrolling by itself; a slow
  tap; and a freeze. The limits are in one place there, each with its reason: 100 px, 200 ms and 300 ms.
- **A jump is a scroll that nothing explains.** A finger's drag and momentum, a wheel, the scroll bar, a key, typing, a
  field taking focus, a resize, going back and a reload's old place explain one. So do the page getting shorter than its
  scroll, and Chrome holding the reader's place as something above grows. A tap that doesn't drag explains nothing, and
  a drag that scrolled nothing stops explaining 100 ms after the first frame that follows its end, so a jump behind a
  tapped or swiped-away sheet counts. It counts from the frame because a flick's first scroll event comes with one, and a
  busy page paints it late.
- **The page's own scrolls are known by wrapping the browser's scroll calls** (`scrollTo`, `scrollBy`, `scrollIntoView`,
  `scrollTop`, `focus`). The place each one leaves the scroller at is the explained one. If the browser then moves it
  somewhere else, as iOS did when a closed board's page went (#1730), that counts. Marking each call site instead would
  make a false jump of every scroll someone adds and forgets to mark.
- **What can't be told apart is stored, not guessed**: the keyboard open, a sheet moving, the page out of focus, and the
  time since the last touch.
- **Freezes come from Long Animation Frames where the browser has them**, with the app's script that ran longest. Elsewhere
  the page watches its frames, only while a finger is down, the page scrolls or a sheet moves, and 200 ms after. An idle
  page asks for no frame.
- **Nothing is sent on its own while the owner is at the page.** The events ride the presence beat the page already
  sends, at most once a minute. What is left goes by `sendBeacon` as the page hides.
- **An event holds no text from the page and no address**: the kind of page, the open sheet's id, the kind of device, the
  build, the time and the size. The hub (`hub/jank.mjs`) keeps only the fields it knows.
- **The hub keeps them for good**, one file a day beside its other day logs, outside the retention table. They belong to
  the owner's devices and not to a board, so `figures` prints them once, after the boards it was asked for.

## Consequences

- A stutter in the scroll itself isn't seen, nor is content moving under a page that doesn't scroll.
- A jump within a second of a key, a focused field or a resize, or during momentum, is taken as explained and missed.
- A page framed in a sheet isn't measured. One that scrolls the page around it would read as a jump.
- A wrapped scroll call reads the scroller's place before it runs, so a jump just before it still counts, and again as
  it returns.
- A Safari before 26.2 has no Event Timing and records no slow taps.
