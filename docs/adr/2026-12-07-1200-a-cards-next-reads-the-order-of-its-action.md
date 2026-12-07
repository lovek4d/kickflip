# A card's Next reads the order of its action

A card's Next line and its live status named different first steps: `actionOf` puts an owed action ahead of open items (since the open-items ADR), while `ownerNextOf` still listed open items first, so one card read "Next: 3 open items +1" beside "Tap Done".

Decision: `ownerNextOf` lists the owner's next in the order `actionOf` picks: a script, the owner's Done, the manual steps or the Merge, then open questions or a pick. The first is the card's action, the rest count as "+N". A Done that open questions hold back is not in the list, as it is not the action.

See [open items come after an owed action](2026-12-07-0100-open-items-come-after-an-owed-action.md) and [the footer reads Action needed and Next names what's yours](2026-12-05-0249-the-footer-reads-action-needed-and-next-names-whats-yours.md), whose Next order this replaces.
