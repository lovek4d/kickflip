# A launch takes its cause under the claim it won

Status: accepted, 2026-12-02 (#1344)

## Context

A builder resume sent while the build's last run was still exiting was lost. `takeRerun` took the rerun mark and its
words off the record, wrote "Resumed: …", and only then did the launch try its exclusive claim, which the exiting
process still held ([A launch is one exclusive claim](2026-11-18-2030-a-launch-is-one-exclusive-claim.md)). The refused
launch left an open record with no mark, no words and no process, which no sweep relaunches. A cleared pause's resume
had the same order. The audit log shows refused reruns on 11/26, 11/28, 11/30, 12/01 and 12/02.

A hand-back (`setItem`'s handBack) closes the record and leaves the claim to the process's exit, so a resume sent on the
hand-back lands in that gap whenever the process outlives it.

## Decision

A launch takes its cause off the card only under the claim it won. `headless.mjs underClaim` wins the claim and runs a
step, which takes the cause and launches with that claim. A refused claim runs no step, so the cause is still due.

- A rerun and a cleared pause (`resumeFor`): the take runs in the step, and the "Resumed: …" line and the cleared Next
  come once the launch is up. A launch that throws puts the cause back.
- A thrown launch is tried again a minute later, not on the next tick: the take and the write back each change a file,
  which brings in a tick at once, so an immediate retry would loop. Its thread line is written on the first failure.
- A grill or prototype: the record opens, and its queue entry drops, in the step. Refused, its written brief or queue
  entry stays due; a stopped run's brief, which is on neither, is queued.
- A rebase run: the record opens and the conflict is recorded in the step.
- A build's start (a pull, a tap, a CI fix, a restart) keeps its order: it opens the record, then launches. A refused
  launch is tracked with pid null, as a launch a hold keeps is, and revive launches it once the claim is free. Under the
  claim instead, a refused tap would leave nothing due.
- A relaunch refused its claim doesn't spend the build's one relaunch.
- A visual agent, a reviewer and a helper are left as they were: each launch's claim is named for its own agent, whose
  earlier run, if any, freed it as its record closed.

No change of the board's data signals that a process has exited, so a tick answers `refused` while a launch is due and
the minute's check runs the next.

## Consequences

- A resume sent during an exit launches within about a minute of it, with its words.
- A launch that keeps being refused writes one "claimed elsewhere" audit line for each tick.
