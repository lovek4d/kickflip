# A busy host holds builds and landers, not planners

Status: superseded by [a busy host holds only builder agents and heavy work](2026-12-29-0510-a-busy-host-holds-only-builder-agents-and-heavy-work.md). Was accepted (owner's answer "A. Builds and landers only" to "Which work should a busy host hold?", 12/02)

Card #1348. The owner, on the fseventsd memory ask: "i think reviewers etc should be allowed to start when busy, busy
should only stop moving to in progress and state changes within in progress (maybe even then specifically things that
use a lot of compute like tests)".

Supersedes in part [a busy Mac holds new work](2026-11-06-0106-a-busy-mac-holds-new-work.md) (its launch part: "while
busy every board holds all new work", planners, visuals and the architecture review included) and
[a bump goes first in every queue](2026-11-19-0242-a-bump-goes-first-in-every-queue.md) (its wording that a busy host
holds the planners a hold queued and briefed planners, visual agents and reviewers unless bumped).

- **What a busy host holds**: the work that moves a card into In Progress or runs within it: the pull and the Implement
  tap, a build's `builder start`, resumes, restarts of a stuck build, reruns, helpers, landers, rebase runs and fix runs,
  Claude and Codex alike. A bumped card's launch still passes it, as before.
- **What it doesn't**: the planners (`domain.mjs plans`): grills, prototypes, visual agents and reviewers, and the
  architecture review, which is a reviewer. They read and write threads and notes, not builds. A prototype or visual
  drives a headless browser; the owner's answer starts them anyway.
- **The one gate**: `heldFor(gate, kind, bumped, planner)` takes whether the launch is a planner's; a busy host holds it
  only when it isn't. Every launch pass says what it launches: the queued and briefed planner passes, `launchPlanner`,
  `builder start` (`plans({kind})`, or `review` for the architecture review's start) and `arch-review.mjs startReview`.
  Every other caller is a build or lander and keeps the default.
- **A pause still holds everything**: a usage pause, Pause board and Pause hub hold planners as before, and a planner one
  holds still queues in `queued-planners.json` with its `planner-held` line. Nothing queues a planner for a busy host
  any more, so the queued planner's `host-busy` line is gone; a held build keeps its `host-busy` line.
- **Unchanged**: running work finishes on a busy host; a build's test runs and a land's wait for the host on their own
  ([test runs wait while the host is busy](2026-11-14-1217-test-runs-wait-while-the-host-is-busy-and-leave-nothing-behind.md)).
  The PR review event still waits for an idle board, which a held build launch keeps from idle.
