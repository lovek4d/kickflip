# Done paging walks the archive's top once it reaches the end

Done's Show more pages the archive on from the last card held (docs/adr/2026-11-04-0307-the-board-keeps-the-newest-100-done-cards.md). A Done card that leaves the board's newest 100 after some pages loaded joins the archive newer than that last card, so paging never reaches it, yet "N older tasks" counts it.

When paging reaches the archive's end and the count still says cards are unreached, Show more walks the archive from its newest page down, adding each card not held, until a page holds one already held. The count then matches what Show more reaches.

The joined cards go in front of the held ones, so the last held card stays the oldest, the cursor paging continues from; a page's cards already held are skipped.

Chosen over a cursor sent to the server: the archive's API stays as it is, and the extra fetch happens only when a card did join.
