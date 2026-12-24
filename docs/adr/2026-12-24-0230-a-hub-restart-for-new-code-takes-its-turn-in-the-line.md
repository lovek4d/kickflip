# A hub restart for new code takes its turn in the line

Status: accepted (lovek4d/kickflip#1976, owner 12/24)

Amends:

- [One heavy job runs at a time on the host](2026-12-24-0130-one-heavy-job-runs-at-a-time-on-the-host.md): the hub's
  restart is an entry in the line, in a group of its own.
- [New code restarts on a busy board once no land is landing](2026-11-16-1500-new-code-restarts-on-a-busy-board-once-no-land-is-landing.md):
  the hub's own restart waits for its turn too. A board server's restart stops no build and waits as before.
- [A build the hub stops starts again after it restarts](2026-11-02-1731-a-build-the-hub-stops-starts-again-after-it-restarts.md):
  one that was waiting keeps its place.

## Context

The hub restarts itself for new code after each land here, and a restart stops every running build, which then starts
from the beginning. An app build takes longer than the gap between lands, so it never finished.

The owner: "i was thinking the hub restart actually goes in as the next queued action after priority bucket (human
clicks, orchestrator bumped)".

## Decision

- **The restart takes a turn like any heavy job**, after the owner's taps on Build, entries placed by hand and bumped
  tasks, and before lands and everything else. So no Build holding the turn is stopped, and no later one can keep the
  restart waiting for good.
- **One entry at a time.** Newer code arriving while it waits adds no other and loses no place: it restarts onto what is
  there when its turn comes. With nothing due then, such as during a rebase, it lets the turn go.
- **It holds the turn until the old hub ends**, and the hub that comes up needs none.
- **Holding it, it still waits for a land that is landing** (a land with nothing to test takes no turn) and for a Build
  of this hub's running beside the line, started by `turn now`.
- **The list shows it as "Hub restart, for new code".** `turn move` and `turn now` work on it; `turn now` starts it
  beside whatever holds the turn, a running Build included.
- **Not in line**: the owner's Restart hub, a stop, a crash's restart and `kickflip update` run by hand, which go at
  once. The new code the hub's own update installs is new code like a pull's, and waits its turn.
- **A Build that was waiting keeps its place through the restart**: data/try.json keeps when it was asked for.

## Consequences

- New hub code waits behind a whole suite or benchmark that holds the turn, as a land does.
- Between the old hub's end and the new one asking again, a waiting Build is in no line, so an entry asked after it may
  take the turn first.

Considered: holding the restart while the hub runs a Build, with no new Build started meanwhile and an hour's limit for
one that hangs. The line does both without rules of its own.
