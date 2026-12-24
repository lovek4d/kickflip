# An agent a failed read kept from launching stays due

Status: accepted, 2026-12-23 (lovek4d/kickflip#1909). Extends [work a failed read stopped is never recorded as handled](2026-12-23-0200-work-a-failed-read-stopped-is-never-recorded-as-handled.md) to the agents that aren't builds. Extended by [one launch attempt decides what a start that didn't launch leaves](2026-12-23-1636-one-launch-attempt-decides-what-a-start-that-didnt-launch-leaves.md).

## Context

A build whose launch a failed read stopped stays tracked, and the minute's check launches it. A planner, an agent beside the work (a visual, a reader, a skill) or a helper was given up: its record closed, with a red line.

## Decision

- **Nothing is written when a failed read stops one.** What it launches from still stands: its brief, its queue entry, its request, or the record its start opened. A failed write can't lose it.
- **An open record that was never launched is a launch due** (`board/briefs-due.mjs` neverLaunched): the board opened it, and it has no session. `launchesDue` lists it as `unlaunched`, and the pass launches it from the record. A launch cut off by a restart is found the same way.
- **It can't launch twice.** The record is read again under the launch claim. The claim of a process that was spawned is kept while that process lives, even when a step after the spawn fails.
- **It says nothing in the thread.** The board's log has the reason.
- **Any other failure is given up as before**, with its line.
- **These launches are `board/agent-launches.mjs`**, out of `runs.mjs`, which is past the size limit.

## Considered

- **Closing the record and putting its brief back.** That takes two more writes at the moment files can't be read, and leaves a closed run that never ran.
