---
status: accepted
---

# A thread line reads once it has shown fully on screen

A card's read mark used to move to its newest line when the card opened and on every update of an open card, so a line
that arrived scrolled off, in a background tab or while the owner was away read at once.

Now an unread line in an open thread (`data-unread`, drawn by `threadMessages`) counts once an IntersectionObserver
sees it fully in view while the page is visible and the owner is not away; a line taller than the screen counts once
it fills it. The mark is still one timestamp (`POST /api/read`), moved to the newest unread line such that it and
every older unread line have shown (`readMark`), so a line seen past an unseen one leaves the mark before the gap.
Opening a card, a banner tap and the open-card update only keep the mark from before the card opened (`markSeen`); a
card never read still starts read at its newest line. The New task dismiss and the banner's answered questions stay
the owner's own taps.

A card's open questions read by their line in the thread, as a message does
([A thing is new until its line has been on screen](2026-12-25-0610-a-thing-is-new-until-its-line-has-been-on-screen.md)).
