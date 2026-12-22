# A builder hands off at once, and the board checks the build

Status: accepted, 2026-12-22 (lovek4d/kickflip#1855). Amends:

- [A hand-back runs the change's own tests and the repo checks](2026-12-22-0515-a-hand-back-runs-the-changes-own-tests-and-the-repo-checks.md): the same tests run, after the builder's command has ended and not inside it, and a failure resumes the builder where it used to refuse the hand-back.
- [Only the board's land pass starts a land](2026-12-21-2345-only-the-boards-land-pass-starts-a-land.md): the pass starts a build's check too.
- [A card holds one land state](2026-12-18-1230-a-card-holds-one-land-state.md): the state now starts at the hand-off, with `checking`.
- [A failed land resumes its builder](2026-12-04-0900-a-failed-land-resumes-its-builder.md): so does a failed check.

## Context

`builder done` ran the build's tests before it handed the build back. The builder's session waited for them in one tool call, which its client cuts off after a while. A builder cut off that way asked again, polled, or ended with its build never handed back. The guards for that (a detached process to follow, a second `done` that joins the first, news read again after the tests) each covered one way it went wrong.

Resuming a builder costs little when it is soon. Over 85 resumed runs in this host's logs:

| Resumed after its last turn | Runs | Median tokens read from the cache | Median tokens written to it |
| --- | --- | --- | --- |
| under 5 minutes | 49 | 136,661 | 1,298 |
| 5 to 60 minutes | 30 | 150,225 | 966 |
| over 60 minutes | 6 | 14,182 | 107,998 |

A check ends within the hour, so a builder it resumes reads nearly all of its context from the cache. Only a build that waited longer, behind a block for one, reloads at full price, and the context limit on a resume already covers that.

## Decision

- **`builder done` stores the hand-off and ends.** A build with calls to verify, or a page change, closes its record, and its card holds land state `checking` with the hand-off's time and commit. No test runs in the command. Uncommitted changes are still refused there.
- **The board's land pass starts the check**, with the same command, launch claim, relaunch count and fault as a land. The card reads "Checking the build" and owes the orchestrator nothing.
- **A check that fails resumes the builder** with each failing test, once, and wakes nobody else. When the board can't resume the builder, the card reads "Check failed" and waits on the orchestrator; `lander` checks it again.
- **A check that passes drops the state**, so the card waits on the orchestrator to verify its calls, from the check's end.
- **A check's end counts only for the hand-off and commit it tested.** One whose build was resumed since writes nothing. A commit made during the check leaves the card in `checking`, and the pass checks the new commit.
- **A check that stopped before it finished starts again once**, then the card fails.
- **What needs no check of its own**: a build with nothing to verify, which goes straight to its land and its full test run, and one with no commits, which goes straight to the orchestrator.
- **A rebase or CI fix run still tests in its own command.** It pushes to an open PR there, and no build waits for the pass. News that arrives during those tests still refuses the hand-back.

A check of a build resumed meanwhile isn't stopped. It says nothing more, ends without touching the branch if its turn hasn't come yet, and no second check of the card starts beside it. A blocked card's check waits for the block to end, as its land does.

## Considered

- A longer tool call, or a hand-off after a set time as other commands have. The builder still waits, and still has to come back for the answer.
- A pass of its own for checks. It would need the land pass's claim, relaunch, fault and server restart handling again.
- Waking the orchestrator at the hand-off, with the check running beside it. It would verify builds that then change.
