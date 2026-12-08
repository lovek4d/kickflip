# A board copied under another HOME runs inert

Twice, builders testing or profiling the board copied its site under a temp HOME and started a board server there. The copy kept the live board's repo (the manifest's `owner.repo`, or the running checkout, neither of which follows HOME) and reached the real hub's port, so its Auto pass pulled live tasks and made worktrees and branches in the real repo. Those branches then blocked the real builds of the same tasks.

- **A home stamp.** board.json `home` is the real path of the HOME the board was made or joined under. `boardFiles` (New board and `kickflip join`) writes it when board.json has none; the hub's `home-stamp` migration writes it once for every board made before.
- **A mismatch is a copy.** A board whose stamp names another HOME than the one its server or CLI runs under is a copy (`settings.mjs copyLine`, read on each check, as board.json can be edited). A board with no stamp is not a copy.
- **A copy runs inert.** Its server runs no Auto pass (no pull, planners, landers, rebases, resumes or reruns), revives no builder and resumes none at a block's end. Its Build, Merge and Run taps, its Serve and Kill and Main's pull, which call the hub, refuse with 409 and the line "this board is a copy made under another HOME (…): a copy builds, lands and runs nothing, and calls no hub". The CLI and MCP commands that build, land or call the hub (`build`, `install`, `builder start`, `builder done`, `builder verified`, `land`, `lander`, `merge`) refuse with the same line.
- **No switch.** Nothing lets a copy build. A join keeps a stamp board.json already has, so joining a copy leaves it inert.
- **Builders are told.** The builder's brief says a board it copies under another HOME runs inert, so a builder testing a copy doesn't take the refusals for a fault.

Reading, data writes, the page and the orchestrator's commands that touch only the board's own files still work in a copy, which is what a test or a profile needs.

Considered:
- guarding the kickflip checkout or the repo root (refusing a worktree outside the HOME's kickflip home): the owner's checkout moving under HOME breaks the map of what follows HOME, and it stops only worktrees, not lands, the hub port or launches.
- a switch that lets a copy build: a copy that builds is the fault, and a test that needs a build makes its own board.
