# A live run never carries a rerun mark

Status: accepted, 2026-12-22 (#1815)

## Context

A build record's `rerun` mark asks the board server to resume a build that isn't running, and a mark untaken for 5 minutes opens the `resuming` wait ([A resume marked on a lander's record is the card's run](2026-12-14-1928-a-resume-marked-on-a-landers-record-is-the-cards-run.md)). A task kept that wait for over two hours while its builder ran and had read the words. The server can't take such a mark, since the live run holds the launch claim, and the wait's advice was to resume again or start a new build, which would put a second builder in the worktree.

Two sequences leave a mark on a live run, both reproduced in `board/resume-live-run.test.mjs`:

- `builder resume` on an In Review task marked the main record without reading whether it was open. A rebase run works on that record while its task stays In Review.
- `builder resume` while the board launches the build: the record is open again and still names the last run's process, which is gone, so it read as a build to resume.

## Decision

- `markRerun` decides on the record it is about to write. A live run gets the words as news, and the thread says "Passed to the builder". A run is live while its record is open and its process lives, its launch is under way, or the board knows no process for it (`liveRun`).
- An In Review task whose run is live isn't moved to In Progress by the resume: its lane follows its runs.
- A mark already stuck on a live run comes off at its builder's next board command or news hook (`takeNews`), which ends the wait. No step by hand is needed.

A record that closed while its session is still up keeps its mark: the board resumes it once that process ends.

## Considered

Hiding the wait while the process lives. The mark would stay and resume the build again, with no new words, once the run closed.
