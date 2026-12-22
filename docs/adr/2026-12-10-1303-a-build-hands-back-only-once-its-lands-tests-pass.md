# A build hands back only once its land's tests pass

Amended by [a hand-back runs the change's own tests and the repo checks](2026-12-22-0515-a-hand-back-runs-the-changes-own-tests-and-the-repo-checks.md): the hand-back runs only those, and the land always runs the full set.

Status: accepted (owner's Implement on the recommended option, 12/10)

Amends [builders run only their own tests; the land runs affected once](2026-11-14-0600-builders-run-only-their-own-tests-and-the-land-runs-affected-once.md):
a build that hands back runs the land's set before it does.

## Decision

- **A hand-back runs the tests its land will run.** `builder done` on the main build, when it hands the task back to the
  orchestrator (judgment calls to verify, or a page change to check), first runs what the land runs (finish.mjs
  `testHandBack`): the repo's test script, else the tests the change affects (affected.mjs `affectedTests`), on the base
  the land lands on, in a land's test turn, a failure main shares excused as the land excuses it. A failure refuses the
  hand-back with each failing test named, as the land's refusal names them, and leaves the build with its builder,
  which fixes it in the same session and runs `builder done` again. A pass hands back as before.
- **The land doesn't pay twice.** A clean pass marks the branch's tip tested, in the tested ref the land already keeps
  (`refs/kickflip/tested/<branch>`). The land skips its run when that commit holds the tree it is about to land and sits
  on the base as it is now (worktree.mjs `testedAsIs`): the land's squash keeps the tree, so an unmoved main lands
  untested again, and a moved main rebases and tests as before. A PR board's push does the same.
- **Left to the land.** A build with no commits beyond the base runs nothing. A failure the land would hand to main's
  fix rather than the card (a touched test that fails on main too, differently) doesn't refuse the hand-back, and a pass
  that excused a main failure marks nothing, so the land runs again and files main's fix.
- **Unchanged.** A `builder done` that lands at once (no calls, no page change) runs the tests in its land, as before.
  `board.mjs test` still runs only the change's own test files.
- **The brief** says `builder done` runs the land's tests, the repo-wide checks among them, and refuses on a failure.

## Why

On 12/10 four verified builds in a row failed their land on repo-wide guard tests (temp dirs, the type check, timer
waits, a style rule) that their builders never ran: `board.mjs test` runs only the files a change adds or edits, and
the guards read every file of a kind without importing any, so only the land's affected set reaches them. Each failure
cost a builder resume, another orchestrator read and a fresh land. Running the land's set at hand-back costs the
builder that run once and the orchestrator reads a build that will pass; the tested ref keeps the land from running it
again. Making `board.mjs test` pick out the guards was cheaper per run but needed a way to tell those tests apart.
