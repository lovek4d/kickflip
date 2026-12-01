# A page change waits for its final visual before it lands

`builder done` with no unverified judgment calls landed the build itself. A build that changed the page and recorded no calls so landed without the final visual the owner asks for on every UI change, and a done card refuses a visual brief afterwards (#1291 landed that way).

Now `builder done` on a build whose change touches a page file (board/affected.mjs `pageFiles`: anything under `board/public/`, and `shared/colors.css`, committed, uncommitted or untracked since its merge base) hands back as a build with calls does, even with none: its records close as handed back, its Next is "Brief the final visual, then run builder verified <key>", and the orchestrator briefs the final visual and runs `builder verified`, which lands it (`verifyCalls` already marks a hand-back with no calls). A build that touches no page file lands on its own as before.

The page is named by these paths, not by a test of what renders: the board's and hub's pages are all served from `board/public`, and the hub's server-built HTML in `hub/*.mjs` is left out, so a change there alone still lands on its own. A board of another repo with no such paths is unaffected.

The hand-back is the build's alone: a lander's, rebase run's or CI fix's `builder done`, and a build whose record is verified already (a lander relaunched as the build it was handed back to), land what the verification let through, so a verified page change never loops back for another visual.
