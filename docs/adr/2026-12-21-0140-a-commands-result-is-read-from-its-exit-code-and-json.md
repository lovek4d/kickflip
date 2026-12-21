# A command's result is read from its exit code and JSON

Applies [workflow logic reads stored fields, never free text](2026-12-15-1538-workflow-logic-reads-stored-fields-never-free-text.md)
to what commands print and what the board's own refusals say. Several decisions matched words: a tool's error text, a
run's log, or a sentence the board had written itself, so a reworded message or a file quoting it changed what happened.

## Decision

Each decision reads a field, stored where the words are made:

| Decision | Reads |
| --- | --- |
| A refused start was a hold (`domain.mjs` `refusal`) | `hold` on the `build-refused` line: `manual`, `usage` or `busy` (`usage-gate.mjs` `holdKindOf`) |
| A lander or rebase run was refused by a busy host | `data/held-starts.json`, marked by the refused start for the run it ran in (`held-starts.mjs`) |
| A run crashed | the signal its launch adds to the run's log as a `kickflip-exit` line (`run-log.mjs` `logExitSignal`) |
| A run is logged out | `error: "authentication_failed"` on its newest assistant event, under an error result |
| A land's rebase conflicted, or its tests failed | `refusal` on the error (`checks.mjs` `landRefusal`) |
| A merge didn't happen | `notMerged` on the error (`merge-card.mjs`) |
| A pull was refused by the try manager | `refused` on the error (`try.mjs`) |
| A PR already exists for the branch | GitHub's list of open PRs for the branch, asked once `gh pr create` fails |
| Local files block a prototype base's move | the files that move, against the edited and untracked ones |
| A failing main has a fix | `data/main-fixes.json` alone |
| An npm version is missing | `error.code` in npm's `--json` output |
| A Slack send can't ever go | the failure's `reason`, one of the connector schema's |

**Where a tool gives only text, one adapter file per tool matches it**, with a comment naming it as the exception this
rule allows: GitHub's hourly limit (`shared/gh.mjs`), Linear's missing entity (`tickets/linear.mjs`), git's reach
faults (`hub/repos.mjs`), `claude --bg`'s session line (`hub/sessions.mjs`), launchd's job state (`shared/service.mjs`)
and a board's build script (`hub/build-log.mjs`).

## Consequences

- A run whose launching process has gone leaves no signal, so its crash reads "its process ended without a result".
- A fix for main filed by hand isn't found by its title. The next land failing there files one ask, which triage folds
  into that fix, and later lands follow the fold.
- Haiku still picks a Slack failure's `reason`. One it leaves out costs the send its 5 tries, as any failure does.
- A `build-refused` line written before `hold` existed keeps its refusal until `builder pick` clears it.
