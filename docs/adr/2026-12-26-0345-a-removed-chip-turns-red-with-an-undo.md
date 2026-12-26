# A removed chip turns red with an undo, and is sent as it goes

The × of a chip in an open card's Tags, Reviewers, Related to, Blocked by and Blocks rows asked the board's confirm
dialog first. That guarded one stray tap with a dialog on every removal, and once it was answered there was no way back.
The owner tried two takes in a prototype and picked "About 5 seconds, then it goes". Once it was live they made it 3 seconds.

- **The × asks nothing.** The chip turns red in its place: a red tint, its name struck through, and an undo icon in the
  ×'s own button, so no chip beside it moves. A tap anywhere on it brings it back, and its name opens nothing until then.
- **It goes after 3 seconds.** A ring round the icon runs down that time, then the chip shrinks away. A resting mouse or
  keyboard focus stops the time; a touch doesn't, since it leaves its hover behind. Each chip has its own time, which a
  live update neither restarts nor ends. With reduced motion the ring steps once a second and nothing shrinks.
- **A double tap removes.** A tap within 400 ms of the removal is the end of a double tap on the ×, so it brings nothing
  back.
- **The removal is sent as the chip goes.** Until then it is held in the browser's stored outbox, so an undo sends
  nothing and leaves no line in the thread, and another device sees the ordinary chip. A removal another device made
  meanwhile sends nothing. A send that fails looks as any other tap's does
  ([a thread message shows at once, and the browser keeps it until sent](2026-11-12-2030-a-thread-message-shows-at-once-and-the-browser-keeps-it-until-sent.md)).
- **Leaving sends every one at once.** The card closing, the page hiding or going, and the board unmounting each send
  what is held, side by side and `keepalive`, since a page on its way out may see no answer to send the next one after. Each goes before the page draws anything, since the browser ends a page
  soon after telling it to go.
- **A killed page's removal goes with the next load.** Each held entry stores `heldUntil`, 5 seconds past the chip's own
  time, which the page holding it moves on while the chip rests. A page that loads leaves an entry alone until then, so
  a second tab never sends one the owner can still undo in the first.
- **A condition's removal names its words**, and the board clears the condition only while it still has them. The owner
  or the orchestrator can put another on in those 3 seconds, which the removal was never about.
- **Picking a red chip's value in its row's search brings it back**, as an undo does.
- **Focus stays on the undo button**, where Enter or Space brings the chip back. When a chip with the focus goes, the next
  × in its row takes it, else the one before, else the add chip. A live region says what was removed and brought back.

**Why red.** AGENTS.md's Colour priority keeps red for faults and what needs the owner now. A chip on its way out is the
second: it is the one thing on the card with a deadline, and what it asks for, a tap to keep it, is the owner's alone. It
matches the red of a button that stops something, and it clears itself in seconds, so it never stands as a fault. It is
no status, so it doesn't compete for a card's dot or badge, and its lane ring keeps its lane's colour.

**What doesn't follow it.** The lists in Settings still ask, since a removal there reaches every board or task that uses
the entry. The × of a search, a filter or a file being attached is as it was.

**Not taken.** The other take kept the chip red until the card closes or the owner leaves the page, which leaves the
removal unsent for as long as the card stays open.

This supersedes [removing a tag or link pill asks to confirm](2026-11-27-2310-removing-a-tag-or-link-pill-asks-to-confirm.md),
and in part [the owner adds and removes blockers by hand](2026-12-04-2330-the-owner-adds-and-removes-blockers-by-hand.md):
no × there asks first.
