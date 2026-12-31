# A task asked for Done owes nothing about its build

lovek4d/kickflip#2180. The owner can choose to close a build without merging it, and the orchestrator then asks for their Done. The finished build still read as waiting for its check, so every wake asked the orchestrator to verify its calls or land it, and both go against that answer. A verified build landed all the same, which is the one thing that can't be taken back.

While a task's `ownerWait` is `close`:

- **No wait asks for the build.** Its judgment calls, its check and its land owe the orchestrator nothing (`awaitsCheck` in `board/land-records.mjs`, and `landWait`).
- **Nothing says a check is coming**: not the run's line, `brief`, the merge wait or the board's idle reading.
- **Nothing else about the build changes.** It stays handed back, its calls stay on the record for `builder calls`, a land still refuses them unverified, and the task stays in its lane, since a move would end the ask.

The quiet reads `ownerWait`, not the stored `waits_on_owner` mark: that is empty once the owner writes again, so the waits come back on a message. `builder resume` ends the ask itself: a task already In Progress moves nowhere at the resume, and a mark left until some later move could outlast the next hand-back.

## The hold

Asking for Done on a task In Progress or In Review also stores `done_asked` (`board/done-ask.mjs`). Any words end the ask, "yes, close it" among them, so the hold is a mark of its own: **a message never lands a build the owner chose to close.** While it stands:

- The land pass starts no land of the build, verified or not, auto merge and the orchestrator's `merge` leave its PRs, and no CI fix run starts.
- A check or a land that fails resumes no builder, and a resume already marked waits.
- A land already running stops just before main moves. Its tests run on.
- A check still runs, since it moves nothing.

`builder verified`, `builder resume`, the owner's Merge and the task's close lift it, so a reopened task isn't held. `builder verified` takes a held build verified already, so none is left with no way on. The waits that come back on a message say the land is held and name those ways, and so does the wait on its calls, as verifying them lands it.

Considered: holding only while the ask stands, so the first message landed a verified build; marking the calls verified as the ask is made, which records a check nobody made and lets the build land; and reading such a task as waiting on the owner rather than `checking`, which moves its phase, ending the ask, and opens its PR to a rebase.
