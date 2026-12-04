# A failed land resumes its builder

Status: accepted, 2026-12-04 (#1368). Amends 2026-11-04-0306 (a verified build lands through a lander) for a land that
already tried, and 2026-11-16-0007 (builder resume) for a build already waiting to resume.

## Context

`builder verified` finishes a handed-back build in the orchestrator's process. When that land failed (a failing test,
a conflict), the build stayed handed back and verified, so the board's land pass (runs.mjs `launchLanders`) treated it
as a build waiting to land. The orchestrator's fix went in with `builder resume`, which marked the record `rerun`. The
tick runs the land pass before the rerun pass, and `landable` never skipped a build marked rerun, so a lander always
took the build first: the lander's `builder start` opened a new record without the rerun mark or its news, and the
rerun pass logged "claimed elsewhere". The orchestrator's words never reached a builder (#1343 on 12/03, #1346 on
12/04, the second after #1344).

The board had two ways to resume the same builder session after a failed land, and they raced. The owner picked one:
a failed land resumes the builder.

## Decision

- **A failed land marks its builder's resume.** When `builder verified`'s finish refuses, the board (runs.mjs
  `landFailed`) adds the refusal's first line to the build record as news from the land ("its land failed: …") and marks
  it `rerun`, as `builder resume` does. The rerun pass resumes the builder's own session (fresh past 150k, as every
  resume) with `rerunBrief`. The verification stays: clearing it would bring every checked call back for another
  verify, and the builder's `builder done` with no new calls lands the build. The mark is written inside the land,
  before its landing marker goes (finish.mjs `finishCard`'s `resume`), so no land pass ever reads the build as
  neither landing (`running`) nor waiting to resume.
- **The land pass skips a build waiting to resume.** `landable` gives such a card the `resuming` skip, so no lander
  launches for it, and its land step reads "Builder resuming to fix its land". This holds for any rerun mark, the
  orchestrator's included.
- **A second resume joins the first.** `builder resume` on a build already marked adds its words to the news the
  resume carries, instead of refusing. The mark's text (the thread's "Resumed: …") stays the first.
- **Not a try.** A refusal on a blocked card marks nothing: the card lands through the land pass once nothing blocks it.
  A build with no Claude session the board launched (a session's own, a Codex one) can't be resumed with words, so its
  land stays the land pass's.

A lander still lands a verified build that hasn't tried to land: one whose question was open at `builder verified`,
one whose block ended, one held on main's own failing test (2026-11-17-0519). A Merge tap's failed land still resumes
the builder with the land's brief directly (finish.mjs `landHeld`); its card is In Review, where no `builder resume`
reaches it.

## Consequences

- After a failed land, the build's own builder gets the failure and the orchestrator's words in one resume.
- The `Lander` record label, its "Lander running" card words and the `lander` audit call still name the land pass's
  run; they no longer run after a failed land.
