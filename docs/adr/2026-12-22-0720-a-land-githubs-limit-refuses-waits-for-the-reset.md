# A land GitHub's limit refuses waits for the reset

A land on a board with pull requests calls GitHub to open its PR. While GitHub's hourly limit holds ([gh refuses while GitHub's hourly limit holds](2026-11-09-1626-gh-refuses-while-githubs-hourly-limit-holds.md)) that call is refused, and #1847 found the board treating it as any refusal: it woke the build's builder with nothing to fix, or, for a build it couldn't resume, said a fault and started a session. Nothing is broken then, and no agent can help.

- **Told apart by the error's field.** `gh` marks a call the limit refused with `limited`, the reset time. The finish's error carries it; no text is read ([Workflow logic reads stored fields, never free text](2026-12-15-1538-workflow-logic-reads-stored-fields-never-free-text.md)).
- **The build stays verified.** A land the pass started stores the time on the card's land, `limited`, and resumes nobody (`finish.mjs` `waitOutLimit`). The build is restamped, so the land after the reset is a first launch and the wait spends no relaunch.
- **A grey hold until then.** The land step reads the time as `rate-limited` (`land-step.mjs`), so the card and its held line read "Landing held: GitHub rate limited, resets at 3:12pm". No change of the board's data says the reset passed, so the minute check's passes look, and the one after it lands: the branch is tested and pushed already, so it opens the PR.
- **A finish typed off the pass fails as before,** printing the refusal to whoever ran it.
- **The secondary limit** names no reset, so it stays an ordinary refusal.
