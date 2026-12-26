# Putting up a page never turns a board into one

Amends [a page joins without a session](2026-11-01-1446-a-page-joins-without-a-session.md), on which names a plain join refuses.

A plain join rewrote whatever entry it was named for unless a session owned it. A board with no session recorded, such as one just imported, became a plain page: its files stayed, and the hub no longer ran it as a board.

## Decision

`kickflip join` with `--port`, `--dir` or `--cmd`, and `kickflip page` with them, refuse a board's name, whether or not the board has a session, and change nothing. One check covers both commands, inside the manifest's lock. A closed name is refused as before, and a page rejoined by its own name still updates.
