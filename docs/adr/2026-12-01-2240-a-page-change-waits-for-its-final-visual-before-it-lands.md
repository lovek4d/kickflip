# A page change waits for the orchestrator's check before it lands

`builder done` with no unverified judgment calls landed the build itself. A build that changed the page and recorded no calls so landed without any check, and a done card refuses a visual brief afterwards (#1291 landed that way). This record first asked for a final visual after the build; the owner then said a visual after a build is a waste unless requested (#1305), so the Next asks for the orchestrator's check only. A final visual before Implement, on a designed UI change, is unchanged.

Now `builder done` on a build whose change touches a page file (board/affected.mjs `pageFiles`: anything under `board/public/`, and `shared/colors.css`, committed, uncommitted or untracked since its merge base) hands back as a build with calls does, even with none: its records close as handed back, its Next is "Check the build, then run builder verified <key>", and the orchestrator checks the build and runs `builder verified`, which lands it (`verifyCalls` already marks a hand-back with no calls). A build that touches no page file lands on its own as before.

The page is named by these paths, not by a test of what renders: the board's and hub's pages are all served from `board/public`, and the hub's server-built HTML in `hub/*.mjs` is left out, so a change there alone still lands on its own. A board of another repo with no such paths is unaffected.

The hand-back is the build's alone: a lander's, rebase run's or CI fix's `builder done`, and a build whose record is verified already (a lander relaunched as the build it was handed back to), land what the verification let through, so a verified page change never loops back for another check.
