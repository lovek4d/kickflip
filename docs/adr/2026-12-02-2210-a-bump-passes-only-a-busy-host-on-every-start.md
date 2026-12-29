# A bump passes only a busy host, on every start

Status: superseded by [a busy host holds only builder agents and heavy work](2026-12-29-0510-a-busy-host-holds-only-builder-agents-and-heavy-work.md): a bump passes nothing. Was accepted (owner, 12/03, on Implement: "parallel run limits still apply, bump only excludes busy host")

Card #1355. [A bump goes first in every queue](2026-11-19-0242-a-bump-goes-first-in-every-queue.md) said a bumped
card's launch passes a busy host. The owner asked for the skill to say so and for the code to be checked. The pull
and the Implement tap did not pass it: their start went through `runs.mjs tapRefusals`, which refused on any busy
host before `builder start`'s own bump-aware check was reached. A bumped card's builder test runs also waited for
the host, unlike its land's.

## Decision

- **`tapRefusals` reads the card's standing bump** (`runs.mjs heldOn`), so a bumped card's pull or tap starts on a
  busy host.
- **A bumped card's builder test runs don't wait for a busy host**: `board.mjs test` and the finish that sends a
  build for review pass the standing bump to `worktree.mjs passTests`, as the land does.
- **A bump passes nothing else.** A usage pause, Pause board and Pause hub still hold it, and so do the limits on
  parallel runs: the In Progress cap, the land test slots and the land queue, where a bump goes first without
  stopping anything running.
