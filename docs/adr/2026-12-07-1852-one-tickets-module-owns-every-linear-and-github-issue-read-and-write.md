# One tickets module owns every Linear and GitHub issue read and write

The first step of the ticket intake service the owner agreed on 12/07: the service is a module inside the hub with its
own interface, which boards and, later, any session subscribe to. Before it can feed anyone, the ticket code has to be
in one place. It straddled the two sides: `board/tickets.mjs` imported `hub/linear.mjs`, and `hub/issue-pull.mjs`
imported `board/tickets.mjs`.

- **One folder.** `tickets/` holds every module that reads or writes a Linear issue or a GitHub issue for a ticket:
  `tickets.mjs` (the ticket layer of
  [one ticket layer arbitrates every ticket action](2026-11-19-1700-one-ticket-layer-arbitrates-every-ticket-action.md):
  sources, ids, link, create, move, comment, the PR poll's moves, and the one assignee policy), `linear.mjs` (Hub's
  Linear key and client), `issue-pull.mjs` (Pull in issues and closing a task whose issue closed upstream) and
  `linear-comments.mjs` (the Linear comment poll and mirror). Board and hub both import from `tickets/`, and neither
  imports the other for ticket code. `board/ticket-paths.test.mjs` fails if a module outside `tickets/` runs
  `gh issue` or calls a Linear issue, or if a board or hub module imports the other side's ticket code.
- **No index file.** The folder's files are the interface: a re-exporting `tickets/index.mjs` would add a layer and
  pull every ticket module, and their imports of board and hub code, into each module that needs one verb.
- **One ticket shape.** A ticket from either source reads as `{id, title, state, assignee, url}`: id `TEAM-n`, or
  `owner/repo#n` for a GitHub issue; state the Linear state's name, or `open` on GitHub; assignee `mine`, `other` or
  `none` by whether the owner is among its assignees, the same three the assignee policy decides on; url the issue's
  page. The pull's open issues from both sources take it (`githubIssue`, `linearIssue`), adding the id as a task
  stores it (`#n` or `TEAM-n`), `createdAt` and `author`. Stored ticket ids stay `#n` and `TEAM-n`: changing them is a
  migration of every board's item files, which this step doesn't need.
- **No behaviour change.** Every ticket test runs through the moved modules, and the assignee policy for a task's own
  ticket moves is the same code.

Left where it is: the GitHub issue listing that rides the hub's one PR query (`hub/pr-report.mjs` `fetchPRs`,
`openIssueNumbers`). Moving it would split that query; the step that feeds GitHub issues to subscribers moves it.
`board/linear-store.mjs` stays on the board side: it is the board's record of what the comment poll heard and posted,
not a call to Linear.
