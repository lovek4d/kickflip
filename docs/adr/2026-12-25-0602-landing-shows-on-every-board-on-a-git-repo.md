# Landing shows on every board on a Git repo

Supersedes [the hub board shows Landing and defaults to Merge](2026-11-05-1100-the-hub-board-shows-landing-and-defaults-to-merge.md), and amends [Landing is one choice](2026-11-05-0200-landing-is-one-choice-draft-pr-ready-pr-or-merge.md) on where it shows.

Landing showed on a GitHub board that builds in its own clone, and on the one board flagged as the hub board. A board on the owner's own folder had no choice though its repo was on GitHub. The owner: Landing "should always be shown for anything that's a Git repository anyway".

## Decision

- **Landing shows on every board whose folder is a Git repo.** Repo facts say so (`git`, `hub/repo-facts.mjs`).
- **The start is by where the board builds.** A board in its own clone of a GitHub repo opens PRs until `board.json` has `prs: false`. A board on the owner's folder is on Merge until it has `prs: true`, so none starts opening PRs by itself.
- **With no GitHub repo, only Merge can be picked.** Draft PR and Ready PR show greyed, and the line under them says they need the repo on GitHub. `settings set prs on` is refused there and `prs` reads off.
- **A board on the owner's folder that opens PRs** builds as the hub board did: each task branches from origin's base branch in the folder, and its finish opens a PR.
- **The migration keeps each board's landing as it was.** An unflagged board on the owner's folder with a stored `prs: true` had no effect from it, so the value goes. A flagged board in its own clone that never set it was on Merge, so it gets `prs: false`. A `board.json` that can't be read stops the board's migration, which runs again at the next start.
- **Each board's own ledger says which meaning its `prs` has.** The migration is a board one, recorded in the board's `data/migrated.json`, so a `prs` picked since is never changed. A new board has it recorded from the start. A closed board runs it when it is reopened. Import runs the same conversion on an older export, and an export made since carries the ledger that says it ran. A pick of Landing runs it first on a board that hasn't yet.

On a plain git remote Merge keeps its meaning there: the task's branch is pushed for the owner to merge, and the section says so.

## Considered

- **One hub migration over every board**: a hub with no boards runs and records none, so on a new install it would run after the first board is added, and delete the Draft PR its owner has picked.
