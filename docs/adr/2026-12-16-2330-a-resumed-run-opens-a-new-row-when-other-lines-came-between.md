# A resumed run opens a new row when other lines came between

Amended by [a land and its retests are resume points of the build's run](2026-12-22-0510-a-land-and-its-retests-are-resume-points-of-the-builds-run.md): a land's start and each time it tests again are resume points too.

Amended by [an agent's notes show everything it was told](2026-12-24-0200-an-agents-notes-show-everything-it-was-told.md): a resumed row's part opens with the words it resumed with, so the resume briefs ask for no "## Resumed" heading.

The owner (12/06), on [every agent run is one row with a notes log and waits on the orchestrator](2026-12-06-1705-every-agent-run-is-one-row-with-a-notes-log-and-waits-on-the-orchestrator.md): "Also thinking we should have resumes start a new section for that agent (e.g. builders) rather than putting that into the same log. But only if there is a different status log in between." A prototype round followed, and the owner picked A on each question: the new row reads "Builder · resumed · <why>" with the earlier row as it was; any other line counts as in between, the owner's and the orchestrator's messages included; and the Notes link opens the agent's one notes file at the row's part, highlighted.

## Decision

- **A resume point.** A run resumes on its own record, so its lines keep their `run`. The board marks where: its resume line stores `run` and `resume: {from, notes_from}` (build-resume.mjs takeRerun for a failed land, the orchestrator's builder resume or a PR's rework; resumePaused for a cleared pause), written only when the run's own session carried on, as a fresh agent past the context cap is a run of its own. A lander's start on the build's run is a resume point too, from `lander`.
- **A new row only after other lines.** threadOf (resumed-rows.mjs sectionRuns) gives a run's lines from a resume point on a `section`, the resume line's time, when any other thread entry or a reply came between the run's previous line and the resume. The run's own calls and summary are no other line. With nothing between, the resume stays in the row it continues.
- **How a resumed row reads.** The page (ui-threads.js runsOf) draws one row per run and section: a later section reads "<agent> · resumed · <why> · <state> · notes", the agent its run's first row's, the why from the stored from (land failed, sent back, PR rework, to land, or what cleared a pause), never from the line's words. An earlier row of a resumed run reads finished, as it was.
- **Notes.** A run keeps its one notes file. `notes_from` is how many lines the notes held as the run resumed, so the resumed part begins there whatever the agent writes. A resumed row's notes link names its section (`notes.html?run=<start>&section=<resume>`); the reader sheet opens the file scrolled to that row's part, marked, and each row of a resumed run marks its own part. The resume briefs ask the agent to head that part "## Resumed: <why>".
- **"Builder resumed" goes.** A resume to land no longer writes the "Builder resumed" line of [a resumed builder posts "Builder resumed" only after something else](2026-11-14-1330-a-resumed-builder-posts-builder-resumed-only-after-something-else.md): its resumed row says it. The line's kind stays so old lines still draw.

## Consequences

- A reviewer's next round is its own record, so it was already its own row; nothing changes for it.
- A resume line from before this change has no `resume`, so those runs stay one row.
- A resumed row whose agent rewrites the notes above `notes_from` marks the lines from that count on, which may not be its own words.

Supersedes [a resumed builder posts "Builder resumed" only after something else](2026-11-14-1330-a-resumed-builder-posts-builder-resumed-only-after-something-else.md), and the first consequence of [every agent run is one row with a notes log and waits on the orchestrator](2026-12-06-1705-every-agent-run-is-one-row-with-a-notes-log-and-waits-on-the-orchestrator.md).
