# A resume marked on a lander's record is the card's run

Status: accepted, 2026-12-14 (#1656)

## Context

[Builder resume takes an In Review task back to building on its open PR](2026-12-10-1028-builder-resume-takes-an-in-review-task-back-to-building-on-its-open-pr.md)
moves the card to In Progress and marks its main build record `rerun`, which domain.mjs reads as a run so no settle
moves the card back before the board server resumes the builder. Reported resumes were dropped anyway: the card moved
to In Progress and back to In Review within a second, no builder started, and one task's PR merged without the fix
the resume carried. The settle moved it back on two paths:

- A lander runs on the card's main record, labelled `Lander`. The resume marks that record, and `changesCode` reads no
  lander as a run that changes code
  ([Only a run that changes code moves an In Review card](2026-11-06-1546-only-a-run-that-changes-code-moves-an-in-review-card.md)),
  so the card's open PR put it back in In Review.
- The marked record is closed, so the card has no running builder and waits on nothing; a PR out of draft then read as
  a ready PR with nothing building it, which
  [In Progress means a builder runs](2026-11-09-1804-in-progress-means-a-builder-runs.md) sends to In Review. This hit
  any resume on a ready PR, the lander's or the builder's.

Back in In Review the mark stays on the record, but the server's rerun pass (domain.mjs `launchesDue`) and its take
(runs.mjs `newsBuild`, `takeRerun`) want the card In Progress, so nothing launched and nothing said so. A resume that
did launch was one whose server tick read the card between the move and the settle.

## Decision

- A record marked `rerun` changes code whatever its label: the lander's record resumes as the build (`takeRerun`
  relabels it Builder).
- A card whose build is marked `rerun` is never idle: the mark is a builder the server is about to resume.
- Backstop: a mark the server hasn't taken `RESUME_GRACE` (5 minutes) after the resume opens a `resuming` wait on the
  orchestrator, in whatever open lane the card reads, until the mark is taken. Its Next points at the rerun entries in
  the audit log, and a builder resume or a new build. A busy host holding the launch has it in hand (owed by no one);
  a block holds it.

A resume on a build still running drops its words another way. `builder resume` passes them as news to the running
builder, and builder done refuses while news waits, but only at its start. A hand-back then runs the land's tests
for minutes, and news that arrives meanwhile was closed with the record, unread. builder done's hand-back step
(builder-done.mjs `testedThenNews`) now refuses the news once its tests pass, before any record closes, delivering
it as the start's refusal does. The builder takes it in and runs builder done again.

[A lander keeps its own record, and a direct land refuses unread news](2026-12-14-2103-a-lander-keeps-its-own-record-and-a-direct-land-refuses-unread-news.md)
moves the lander off the main record, so a resume after a land marks the builder's own record; the relabel stays for
a main record a lander ran on before then. It also makes a direct land refuse the news its tests ran past.

## Consequences

- A builder resume on an In Review task keeps it In Progress until its builder starts, whatever ran last and whether
  its PR is a draft.
- A resume dropped for a cause still unknown shows to the orchestrator instead of sitting on the record.
