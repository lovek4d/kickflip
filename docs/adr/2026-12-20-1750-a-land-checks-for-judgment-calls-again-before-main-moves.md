# A land checks for judgment calls again before main moves

Status: accepted (orchestrator's triage, 12/18). Superseded in part by [upgrades from before 0.34.0
go](2026-12-31-2002-upgrades-from-before-0-34-0-go.md): `land` takes no `--dir`, so it lands no other folder's records.

Amends [A builder records its judgment calls and the session verifies them before land](2026-11-03-0514-a-builder-records-its-judgment-calls-and-the-session-verifies-them.md):
its check runs at the end of a land as well as at the start.

## Decision

- **A finish checks twice.** finish.mjs `finishCard` checks for unverified calls as it starts, and again at its last
  step (`lastCheck`), beside the check for unread news: under the land lock before the fast-forward, before a build is
  held for the owner's Merge, before a land waits on main's own fix (which stamps the build verified), and before a
  pull-request board pushes the branch.
- **The first check refuses; the last one hands back.** A call that came in while the finish ran closes the build's
  records as handed back, with the Next `builder done` sets for a build with calls (hand-back-calls.mjs
  `handBackLateCalls`). Main hasn't moved and nothing is pushed. The builder isn't sent round again: its work is
  finished and only the orchestrator's check is owed.
- **The tests already run count.** The tested commit stays marked (land.mjs `markTested`, which a pull-request board's
  finish now sets too), so `builder verified` lands it without testing again while main stays where it was.
- **A land of another folder's records refuses instead.** `land --dir` reads calls the task's own hand-back can't
  close.

## Why

A land can wait an hour for its turn to test, and its builder still runs meanwhile. A call recorded a minute after a
land started was never put to the orchestrator, and the build landed unchecked.
