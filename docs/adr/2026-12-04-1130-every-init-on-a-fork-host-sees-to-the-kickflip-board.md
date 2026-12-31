---
status: superseded
---

# Every init on a fork host sees to the kickflip board

Superseded by [setup prepares an empty hub](2026-12-30-2230-setup-prepares-an-empty-hub.md): no init makes or reopens a board.

Amends [init asks fork or base and records the choice](2026-11-30-1200-init-asks-fork-or-base-and-records-the-choice.md)
and [init --fork forks kickflip, links it and makes a Kickflip Hub board](2026-11-28-2211-init-fork-forks-kickflip-links-it-and-makes-a-kickflip-hub-board.md).
Only `--fork`, or choosing fork, joined a board. A recorded choice isn't asked again, so a later init on a fork host
made none, even once the board was deleted.

## Decision

- The first question reads "Clone and fork kickflip repo for personalization?" (y/n): yes is fork, no is base.
- On a host recorded as `fork`, every `init` and `doctor --fix`, and `init --fork`, runs one board check on the
  checkout. An open or starting board on it is kept. With only a closed one, it asks "Reopen closed kickflip board?":
  yes reopens it, no leaves it closed, and the next init asks again. With no board at all it joins the checkout as
  kickflip without asking.
- With no terminal, or under `--json`, nothing is reopened; a missing board is still made. `--dry-run` does neither.
- A base host gets no question and no board.
- The checkout is the one kickflip runs from, which the fork's npm link makes it: a clone at `<login>/kickflip` in the
  clone home. Run from anywhere else, init says so and makes no board, rather than asking gh who the login is.
- The init that `init --fork` runs from the checkout leaves the board to its caller
  (`KICKFLIP_BOARD_BY_CALLER`), so the reopen question is asked once, and a checkout older than this check still gets
  its board.
