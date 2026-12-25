# A PR's description is replaced only through pr body

Issue lovek4d/kickflip#1281. A board session edited an open PR's description with raw `gh`: `gh pr view --json body`
run outside a git repo failed, its redirect left an empty file, and a later `gh pr edit --body-file` published it,
blanking the description until the owner noticed. The board had no command for a PR's description; the only guard
on an empty body was a builder's `--body-file` at `builder done`.

## Decision

- **`board.mjs pr body <pr> --file <md> [--force]`** (`board/pr-body.mjs`) replaces a PR's description: a number in
  the board's repo or `owner/repo#n` in another, the repo resolved from the board, so the working directory doesn't
  matter.
- It reads the current body with `gh pr view --json body` first, and a failed read refuses: nothing is replaced on a
  body it couldn't see.
- It refuses a blank body, and one under half the current body's trimmed length unless `--force`. The new body is
  text that leaves the board, so it is checked for task keys and short `#N` as a builder's `--body-file` is.
- Before the edit it saves the current body to `data/pr-bodies/<task>/<owner>__<repo>-<n>-<UTC time>.md`, the task
  being the card that holds the PR (`data/pr-bodies/` when none does), and prints that path so a wrong edit can be
  undone.
- **It keeps the footer**: the board itself adds none to a PR's body, so the footer a board PR carries is the
  builder's `🤖 Generated with …` attribution line. When the current body has that line and the new one doesn't, it
  is appended.
- `SKILL.md` says to edit a PR's description only with `pr body`, never `gh pr edit`. The orchestrator's MCP tools
  gain `pr_body`.
- The pr commands' help moved to `board/bin/pr-usage.mjs` and the MCP tool schema helpers to `board/mcp-schema.mjs`,
  so `board/bin/board.mjs` and `board/mcp-tools.mjs` stay under their size ceilings.

## Consequences

- An orchestrator's `gh pr edit` of a body is refused by a guard
  ([The board refuses an orchestrator's description edits and Slack posts](2026-12-25-1605-the-board-refuses-an-orchestrators-description-edits-and-slack-posts.md)).
- Saved bodies accumulate under `data/pr-bodies/`; nothing prunes them.
- The finish's own `gh pr edit` (`finish.mjs`, a builder's `--body-file` on an open PR) is unchanged: it has its own
  empty-body guard at `builder done`.
