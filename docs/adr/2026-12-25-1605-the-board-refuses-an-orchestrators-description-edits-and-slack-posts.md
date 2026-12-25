# The board refuses an orchestrator's description edits and Slack posts

Issue lovek4d/kickflip#2067. The orchestrator's skill told it not to do some things that the board can refuse instead,
naming the right command at the moment of the mistake. The owner chose which, one question for each.

## Decision

- **The builders' guard learns an orchestrator role.** `hooks-plugin/hooks/builder-guard.mjs orchestrator` runs as a
  PreToolUse hook on Bash and on the Slack connector's tools, in `BG_SETTINGS` (`board/agents.mjs`), the settings of every
  session the hub starts or resumes. A folder check won't do: planners and readers share the orchestrator's folder. Its
  role has none of the builder's refusals.
- **A PR description edited with gh is refused**, naming `pr body`: `gh pr edit` with a body flag, and a `gh api` write of
  a body to a pull. Title, labels and reviewers pass. A request with a payload file (`--input`) counts as holding a body,
  and one with fields and no method is a POST, which GitHub takes as the PATCH. The board's own `gh pr edit` runs inside
  node, so the hook never sees it.
- **Every Slack connector tool that isn't one that searches or reads is refused**, naming `slack post`, and `slack say`
  for the owner's explicit ask. The reading tools are listed, so one the guard doesn't know is refused. The hub's own Slack
  call takes no `--settings`, so it has no guard and still posts
  ([Slack goes through Claude's Slack connector, once a minute](2026-12-04-0800-slack-goes-through-claudes-slack-connector-once-a-minute.md)).
- **The rules event asks for the answer**, a reply to the event, which Board settings already shows.
- **The skill drops the lines these replace.**
- **Not refused:** switching a branch and killing a run (hardly or never happened; the kill instruction stays), a
  question that names a file.

## Consequences

- A session already open gets the guard when it next starts or resumes.
- It stops slips, not a command hidden in a script, nor a GraphQL mutation.
- A reading tool the connector adds is refused until it is listed. The list was written without the connector's own tool
  list to read, since Slack isn't connected on the host this was built on.

Amends [A PR's description is replaced only through pr body](2026-12-10-0922-a-prs-description-is-replaced-only-through-pr-body.md):
an orchestrator's `gh pr edit` of a body now has a guard.
