# A Home Screen app checks its sizes as it comes back

Status: accepted, 2026-12-31 (lovek4d/kickflip#2289)

Amends [the page records its jumps, slow taps and freezes](2026-12-18-2245-the-page-records-its-jumps-slow-taps-and-freezes.md). A neighbour of [an iPhone's Home Screen page goes back once the keyboard has closed](2026-12-26-1057-an-iphones-home-screen-page-goes-back-once-the-keyboard-has-closed.md).

## Context

An iPhone's Home Screen app was left and came back with the header and + a keyboard's height up the screen and no keyboard up, and New task then opened partly behind the keyboard. Measured off the owner's screenshots, both stood 347pt too high. A simulated iPhone of that screen size (iOS 27.3) never did it, over eight ways of leaving and coming back, so the cause is likely iOS keeping a keyboard's space, and which of the page's sizes was wrong is not known.

## Decision

- **The Home Screen app looks on each return** (`board/public/shell.js`), 400ms after `visibilitychange`, `pageshow` or `focus`, once iOS has settled, and again a second later, as the keyboard can come back by itself.
- **It looks for three faults, each its own reason in the record**: the view slid over the page, the visible area over 100pt short of the page, and the page itself over 100pt short of the tallest it has stood at that width.
- **It never looks with a box typed in, under a pinch zoom or in a browser tab**, and a healthy page is left alone.
- **It tries to repair what it finds.** A slid view goes back by as far as it is slid. Otherwise the page scrolls 1px and back, a frame apart. The second is a trial for the two faults that are no slide: other projects report it without having checked it on an iPhone, and a scroll there and back did nothing for the 68pt fault of the 26 December decision.
- **Each return with a fault is recorded as jank, kind `stuck`**: the faults seen, those still there after, the sizes before and after, the event that told of the return, and the versions the user agent gives. No words typed and no task names. The hub keeps them in the jank log, and `figures` prints each group's largest.
- **A stuck record is sent at once**, unlike the rest of jank: the owner may close the app to clear the fault, which would lose what the page still holds.

## Consequences

- Nothing proves the repair until the fault comes back on the owner's phone. When a `stuck` record appears, its sizes say what to try next.
- A fault that leaves all three healthy, such as fixed boxes alone hanging high, is not seen.
- A page iOS reloaded while already stuck has stood no taller, so the third fault isn't found there.
- A record may not name the exact iOS: from iOS 26 the user agent's OS version is frozen, and a Home Screen app's may carry no Safari version.

## Considered

- **Closing the keyboard as the app is left.** It changes how coming back feels, for a fault it may not prevent.
- **A page for the owner to test by hand.** The fault comes and goes, and the page may not bring it on.
- **Keeping the tallest height on the device.** A window that has since become shorter for good would read as stuck on every return.
