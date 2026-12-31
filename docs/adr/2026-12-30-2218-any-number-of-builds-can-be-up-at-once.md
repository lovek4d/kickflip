# Any number of builds can be up at once

Status: accepted (owner, T-2046: "lets drop that setting entirely, allow any number of builds in parallel. serving something that has to be hosted and takes up resources should be a separate task to sort out, file a ticket", 12/30)

Supersedes in part [every hub limit takes the same turns](2026-11-19-0800-every-hub-limit-takes-the-same-turns.md) (card
serves, Maximum parallel serves) and [one Build button carries a task's build](2026-12-23-0345-one-build-button-carries-a-tasks-build.md)
(Maximum parallel builds still refusing one past it).

## Decision

- **No setting limits how many tasks' builds are up.** Maximum parallel builds is gone from the Capacity section, with
  its route and the refusal past it, and a `serves` key left in `settings.json` is ignored.
- **A build still waits its turn in the host's one line while it compiles**
  ([one heavy job runs at a time on the host](2026-12-24-0130-one-heavy-job-runs-at-a-time-on-the-host.md)), then stays
  up with any number of others.
- **What running apps take from the Mac is its own task**, not a count of them.

## Consequences

- A task's build stays up until the owner kills it or its task no longer needs it, so memory use grows with the tasks
  built.
- Each build that serves a website still holds one of the hub's try ports, so that range remains a physical bound.
